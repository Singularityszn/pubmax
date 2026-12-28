// Storage only. The caller still checks each expanded price and decides its authority.
// Each layout preserves the fields actually present, in their original order.
// Dictionary entries are JSON scalars, so null, zero and "0" remain distinct.
export const UK_PRICE_BUNDLE_VERSION = 2;

type Value = string | number | boolean | null;
type PackedPrices = {
  version: typeof UK_PRICE_BUNDLE_VERSION;
  layouts: string[][];
  values: Record<string, Value[]>;
  rows: number[][];
};

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error("Malformed UK price bundle");
}

function validField(key: unknown): key is string {
  return typeof key === "string" && /^[a-z][a-zA-Z0-9]*$/.test(key) &&
    !Object.hasOwn(Object.prototype, key) && key !== "prototype";
}

function scalar(value: unknown): value is Value {
  return value === null || typeof value === "string" || typeof value === "boolean" || Number.isFinite(value);
}

/** Assign indices on first occurrence for deterministic, lossless rebuilds. */
export function packUkPriceBundleRows(input: readonly Record<string, unknown>[]): PackedPrices {
  const layouts: string[][] = [];
  const values: Record<string, Value[]> = {};
  const shapeIds = new Map<string, number>();
  const indices = new Map<string, Map<Value, number>>();
  let lastId: number | undefined;

  function layoutId(keys: string[]): number {
    if (lastId !== undefined) {
      const previous = layouts[lastId]!;
      if (keys.length === previous.length && keys.every((key, i) => key === previous[i])) return lastId;
    }
    const shape = JSON.stringify(keys);
    let id = shapeIds.get(shape);
    if (id === undefined) {
      check(keys.length && keys.every(validField));
      id = layouts.length;
      shapeIds.set(shape, id);
      layouts.push(keys);
      for (const key of keys) {
        if (!indices.has(key)) {
          values[key] = [];
          indices.set(key, new Map());
        }
      }
    }
    lastId = id;
    return id;
  }

  const rows = input.map(row => {
    const keys = Object.keys(row).filter(key => row[key] !== undefined);
    const codes = [layoutId(keys)];
    for (const key of keys) {
      const value = row[key];
      check(scalar(value));
      const index = indices.get(key)!;
      let code = index.get(value);
      if (code === undefined) {
        code = values[key]!.length;
        index.set(value, code);
        values[key]!.push(value);
      }
      codes.push(code);
    }
    return codes;
  });
  return { version: UK_PRICE_BUNDLE_VERSION, layouts, values, rows };
}

/** Keep v1 arrays readable for replays. Reject invalid references before returning any data. */
export function expandUkPriceBundleRows(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  check(raw !== null && typeof raw === "object");
  const { version, layouts, values, rows } = raw as Partial<PackedPrices>;
  check(version === UK_PRICE_BUNDLE_VERSION && Array.isArray(layouts) && Array.isArray(rows));
  check(values && typeof values === "object" && !Array.isArray(values));
  for (const [field, dictionary] of Object.entries(values)) {
    check(validField(field) && Array.isArray(dictionary) && dictionary.every(scalar));
  }
  const columns = layouts.map(keys => {
    check(Array.isArray(keys) && keys.length && new Set(keys).size === keys.length);
    return keys.map(key => {
      check(validField(key) && Object.hasOwn(values, key));
      return { key, dictionary: values[key]! };
    });
  });
  return rows.map(codes => {
    check(Array.isArray(codes) && Number.isInteger(codes[0]));
    const layout = columns[codes[0]!];
    check(layout && codes.length === layout.length + 1);
    const row: Record<string, Value> = {};
    for (let i = 0; i < layout.length; i++) {
      const { key, dictionary } = layout[i]!;
      const index = codes[i + 1]!;
      check(Number.isInteger(index) && index >= 0 && index < dictionary.length);
      row[key] = dictionary[index]!;
    }
    return row;
  });
}
