import { crc32 } from "node:zlib";

import { createUkPriceBundleRowParser, parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { expandUkPriceBundleRows, packUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { UK_PRICE_INDEX_DIGEST_LENGTH, UK_PRICE_INDEX_MAGIC } from "@/lib/ukPriceIndexFile.mjs";

// The price bundle laid out so that one pub costs one small decode.
//
//   magic, bundle digest | u32 header length | header JSON | u32 end offset per venue | row codes | crc32
//
// The header holds the shared dictionaries. A row is its layout number, then one
// dictionary code per field, as LEB128 varints. Rows sit together by venue, in bundle
// order. The checksum covers all bytes before it and is tested once, when the file opens, so
// a damaged copy is unavailable to every reader. Every row still passes parseUkPriceBundleRows when it is read, so the index
// decides nothing about a price or its authority.

type Header = {
  venues: string[];
  layouts: string[][];
  values: Record<string, (string | number | boolean | null)[]>;
};

const PREFIX_BYTES = UK_PRICE_INDEX_MAGIC.length + UK_PRICE_INDEX_DIGEST_LENGTH;

function writeVarint(out: Buffer, at: number, value: number): number {
  while (value > 127) {
    out[at++] = (value & 127) | 128;
    value >>>= 7;
  }
  out[at] = value;
  return at + 1;
}

export function encodeUkPriceIndex(raw: unknown, digest: string): Buffer {
  const rowsOf = new Map<string, Record<string, unknown>[]>();
  const parseRow = createUkPriceBundleRowParser();
  for (const row of expandUkPriceBundleRows(raw) as Record<string, unknown>[]) {
    // Check the normalised copy, but pack the original fields in their original order.
    if (!parseRow(row)) continue;
    const id = row.venueId as string;
    const held = rowsOf.get(id);
    if (held) held.push(row);
    else rowsOf.set(id, [row]);
  }
  const venues = [...rowsOf.keys()];
  const { layouts, values, rows } = packUkPriceBundleRows([...rowsOf.values()].flat());
  // Each dictionary or layout index fits in 32 bits, at most five varint bytes.
  const body = Buffer.alloc(rows.reduce((size, row) => size + row.length, 0) * 5);
  let used = 0;
  const ends = Buffer.alloc(venues.length * 4);
  let next = 0;
  venues.forEach((id, index) => {
    for (let left = rowsOf.get(id)!.length; left > 0; left -= 1) {
      for (const code of rows[next]!) used = writeVarint(body, used, code);
      next += 1;
    }
    ends.writeUInt32LE(used, index * 4);
  });
  const header = Buffer.from(JSON.stringify({ venues, layouts, values } satisfies Header));
  const headerLength = Buffer.alloc(4);
  headerLength.writeUInt32LE(header.length);
  const file = Buffer.concat([
    Buffer.from(UK_PRICE_INDEX_MAGIC + digest, "latin1"), headerLength, header, ends, body.subarray(0, used),
  ]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32LE(crc32(file));
  return Buffer.concat([file, checksum]);
}

/** The bundle's rows by venue. A pub is decoded when it is first asked for. */
export class UkPriceIndex implements ReadonlyMap<string, readonly UkPriceBundleRow[]> {
  readonly #file: Buffer;
  readonly #header: Header;
  readonly #position: Map<string, number>;
  readonly #endsAt: number;
  readonly #rowsAt: number;
  readonly #decoded = new Map<string, UkPriceBundleRow[]>();

  constructor(file: Buffer) {
    if (file.toString("latin1", 0, UK_PRICE_INDEX_MAGIC.length) !== UK_PRICE_INDEX_MAGIC) {
      throw new Error("Not a UK price index");
    }
    const checksumAt = file.length - 4;
    if (crc32(file.subarray(0, checksumAt)) !== file.readUInt32LE(checksumAt)) {
      throw new Error("Damaged UK price index");
    }
    this.#file = file;
    const headerAt = PREFIX_BYTES + 4;
    this.#endsAt = headerAt + file.readUInt32LE(PREFIX_BYTES);
    this.#header = JSON.parse(file.toString("utf8", headerAt, this.#endsAt)) as Header;
    const { venues } = this.#header;
    this.#rowsAt = this.#endsAt + venues.length * 4;
    this.#position = new Map(venues.map((id, index) => [id, index]));
  }

  #end(index: number): number {
    return this.#file.readUInt32LE(this.#endsAt + index * 4);
  }

  #decode(id: string, index: number): UkPriceBundleRow[] {
    const { layouts, values } = this.#header;
    const file = this.#file;
    let at = this.#rowsAt + (index === 0 ? 0 : this.#end(index - 1));
    const end = this.#rowsAt + this.#end(index);
    const varint = () => {
      let value = 0;
      for (let shift = 0; ; shift += 7) {
        if (at >= end) throw new Error(`UK price index: the rows of ${id} run past their range`);
        const byte = file[at++]!;
        value |= (byte & 127) << shift;
        if (byte < 128) return value;
      }
    };
    const rows: Record<string, unknown>[] = [];
    while (at < end) {
      const row: Record<string, unknown> = {};
      for (const key of layouts[varint()]!) row[key] = values[key]![varint()];
      if (row.venueId !== id) throw new Error(`UK price index: ${id} holds a row of another pub`);
      rows.push(row);
    }
    return parseUkPriceBundleRows(rows);
  }

  get(id: string): UkPriceBundleRow[] | undefined {
    const held = this.#decoded.get(id);
    if (held) return held;
    const index = this.#position.get(id);
    if (index === undefined) return undefined;
    const rows = this.#decode(id, index);
    this.#decoded.set(id, rows);
    return rows;
  }

  get size(): number {
    return this.#position.size;
  }

  has(id: string): boolean {
    return this.#position.has(id);
  }

  keys() {
    return this.#position.keys();
  }

  /** A walk keeps what it decodes, because the reader that ranks every pub walks them more than once. */
  *entries(): MapIterator<[string, UkPriceBundleRow[]]> {
    for (const id of this.#position.keys()) yield [id, this.get(id)!];
  }

  *values(): MapIterator<UkPriceBundleRow[]> {
    for (const [, rows] of this.entries()) yield rows;
  }

  [Symbol.iterator]() {
    return this.entries();
  }

  forEach(visit: (rows: UkPriceBundleRow[], id: string, map: ReadonlyMap<string, readonly UkPriceBundleRow[]>) => void): void {
    for (const [id, rows] of this) visit(rows, id, this);
  }
}
