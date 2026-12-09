export function normaliseMapSearchText(value: string | undefined): string {
  if (!value) return "";
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en-GB")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function oneNameEdit(left: string, right: string): boolean {
  if (Math.min(left.length, right.length) < 4 || Math.abs(left.length - right.length) > 1) return false;
  let index = 0;
  while (index < left.length && left[index] === right[index]) index += 1;
  if (left.length !== right.length) {
    const [shorter, longer] = left.length < right.length ? [left, right] : [right, left];
    return shorter.slice(index) === longer.slice(index + 1);
  }
  return left.slice(index + 1) === right.slice(index + 1) || (
    left[index] === right[index + 1] && left[index + 1] === right[index] &&
    left.slice(index + 2) === right.slice(index + 2)
  );
}

function compactName(value: string): string {
  return value.replace(/^the /, "").replaceAll(" ", "");
}

type NameTier = 0 | 1 | 2 | 3 | 4 | null;

export type MapSearchQuery = {
  text: string;
  wholeWords: string;
  wordPrefix: string | null;
  compact: string;
};

export function prepareMapSearchQuery(rawQuery: string): MapSearchQuery | null {
  const text = normaliseMapSearchText(rawQuery);
  if (!text) return null;
  return {
    text,
    wholeWords: ` ${text} `,
    wordPrefix: text.includes(" ") ? null : ` ${text}`,
    compact: compactName(text),
  };
}

export function prepareMapSearchNames(labels: readonly string[]): string[] {
  return labels.flatMap((label) => label.includes("&")
    ? [normaliseMapSearchText(label), normaliseMapSearchText(label.replaceAll("&", " "))]
    : [normaliseMapSearchText(label)]);
}

export function mapSearchPreparedNameTier(names: readonly string[], query: MapSearchQuery): NameTier {
  let tier: 1 | 2 | 3 | 4 | null = null;
  for (const name of names) {
    if (!name) continue;
    if (name === query.text) return 0;
    const compact = compactName(name);
    if (compact === query.compact) return 0;
    let candidate: 1 | 2 | 3 | 4 | null = null;
    if (` ${name} `.includes(query.wholeWords)) {
      candidate = 1;
    } else if (name.startsWith(query.text) || (query.wordPrefix !== null && name.includes(query.wordPrefix))) {
      candidate = 2;
    } else if (query.text.length >= 2 && name.includes(query.text)) {
      candidate = 3;
    } else if (oneNameEdit(query.compact, compact) ||
      name.split(" ").some((word) => oneNameEdit(query.text, word))) {
      candidate = 4;
    }
    if (candidate !== null && (tier === null || candidate < tier)) tier = candidate;
  }
  return tier;
}

export function mapSearchNameTierForQuery(labels: readonly string[], query: MapSearchQuery): NameTier {
  return mapSearchPreparedNameTier(prepareMapSearchNames(labels), query);
}

export function mapSearchNameTier(labels: readonly string[], rawQuery: string): NameTier {
  const query = prepareMapSearchQuery(rawQuery);
  return query ? mapSearchNameTierForQuery(labels, query) : null;
}
