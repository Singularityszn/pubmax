import { venueSearchNames } from "@/lib/venueSearchNames.mjs";

export function normaliseMapSearchText(value: string | undefined): string {
  if (!value) return "";
  if (/^[a-zA-Z0-9]+(?: [a-zA-Z0-9]+)*$/.test(value)) return value.toLowerCase();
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

export function compactName(value: string): string {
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

export type MapSearchNameThenArea = { name: string; area: string; areaWord: string };

// A query can have any number of words. No pub name has this many.
const MAX_NAME_WORDS = 12;

/** Each way to read a query as a complete name and then the start of an area: "the crown hill" is "crown" then "hill". */
export function mapSearchNameThenArea(query: MapSearchQuery): MapSearchNameThenArea[] {
  const splits: MapSearchNameThenArea[] = [];
  if (query.wordPrefix !== null) return splits;
  const text = query.text.replace(/^the /, "");
  for (let space = text.indexOf(" "); space !== -1 && splits.length < MAX_NAME_WORDS; space = text.indexOf(" ", space + 1)) {
    const area = text.slice(space + 1);
    splits.push({ name: text.slice(0, space).replaceAll(" ", ""), area, areaWord: ` ${area}` });
  }
  return splits;
}

export function prepareMapSearchNames(labels: readonly string[]): string[] {
  const names: string[] = [];
  for (const label of labels) {
    names.push(normaliseMapSearchText(label));
    if (label.includes("&")) names.push(normaliseMapSearchText(label.replaceAll("&", " ")));
  }
  return names;
}

type NamedPlace = { id: string; name: string; sourceName?: string };
type PreparedName = { name: string; compact: string; whole: string; words: string[] };
const preparedByPlace = new WeakMap<NamedPlace, NamedPlace & { labels: PreparedName[] }>();

/** Names stay with the loaded row. Neither queries nor unloaded shards are retained. */
export function placeNameTier(place: NamedPlace, query: MapSearchQuery, address?: string): NameTier {
  let saved = preparedByPlace.get(place);
  const { id, name, sourceName } = place;
  if (!saved || saved.id !== id || saved.name !== name || saved.sourceName !== sourceName) {
    const labels = prepareMapSearchNames(venueSearchNames(place)).map((label) => ({
      name: label, compact: compactName(label), whole: ` ${label} `, words: label.split(" "),
    }));
    saved = { id, name, sourceName, labels };
    preparedByPlace.set(place, saved);
  }
  const tier = mapSearchPreparedNameTier(saved.labels, query);
  if (tier !== null || !address || query.wordPrefix) return tier;
  // A complete current or former name plus a town can distinguish two pubs.
  // Read the address only when the query starts with that name.
  const text = query.text.replace(/^the /, "");
  for (const label of saved.labels) {
    const prefix = label.name.replace(/^the /, "") + " ";
    if (text.startsWith(prefix) && ` ${normaliseMapSearchText(address)} `.includes(` ${text.slice(prefix.length)} `)) return 3;
  }
  return null;
}

type BasePlace = NamedPlace & { address: string; unnamed?: boolean };

/** An unnamed pub's "Pub" is a label, not a name a drinker can search for. */
export function basePlaceNameTier(place: BasePlace, query: MapSearchQuery): NameTier {
  return place.name && !place.unnamed ? placeNameTier(place, query, place.address) : null;
}

/** True when the search list would name one of these places for the query. */
export function namesBasePlace(places: readonly BasePlace[], rawQuery: string): boolean {
  const query = prepareMapSearchQuery(rawQuery);
  return query !== null && places.some((place) => basePlaceNameTier(place, query) !== null);
}

export function mapSearchPreparedNameTier(names: readonly (string | PreparedName)[], query: MapSearchQuery): NameTier {
  let tier: 1 | 2 | 3 | 4 | null = null;
  for (const label of names) {
    const prepared = typeof label === "string" ? null : label;
    const name = typeof label === "string" ? label : label.name;
    if (!name) continue;
    if (name === query.text) return 0;
    const compact = prepared?.compact ?? compactName(name);
    if (compact === query.compact) return 0;
    let candidate: 1 | 2 | 3 | 4 | null = null;
    if ((prepared?.whole ?? ` ${name} `).includes(query.wholeWords)) {
      candidate = 1;
    } else if (name.startsWith(query.text) || (query.wordPrefix !== null && name.includes(query.wordPrefix))) {
      candidate = 2;
    } else if (query.text.length >= 2 && name.includes(query.text)) {
      candidate = 3;
    } else if (oneNameEdit(query.compact, compact) ||
      (query.text.length >= 4 && (prepared?.words ?? name.split(" ")).some((word) => oneNameEdit(query.text, word)))) {
      candidate = 4;
    }
    if (candidate !== null && (tier === null || candidate < tier)) tier = candidate;
  }
  return tier;
}

export function mapSearchNameTier(labels: readonly string[], rawQuery: string): NameTier {
  const query = prepareMapSearchQuery(rawQuery);
  return query ? mapSearchPreparedNameTier(prepareMapSearchNames(labels), query) : null;
}
