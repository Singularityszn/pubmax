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

function compactName(value: string): string {
  return value.replace(/^the /, "").replaceAll(" ", "");
}

type NameTier = 0 | 1 | 2 | 3 | 4 | null;

export type MapSearchQuery = {
  text: string;
  wholeWords: string;
  wordPrefix: string | null;
  compact: string;
  /** Each way to read the query as a complete name and then more words: name, with and without "the", to the rest. */
  nameThenRest: ReadonlyMap<string, string> | null;
};

function nameThenRest(text: string): Map<string, string> | null {
  const bare = text.replace(/^the /, "");
  if (!bare.includes(" ")) return null;
  const splits = new Map<string, string>();
  for (let space = bare.indexOf(" "); space !== -1; space = bare.indexOf(" ", space + 1)) {
    const name = bare.slice(0, space);
    const rest = bare.slice(space + 1);
    splits.set(name, rest).set(`the ${name}`, rest);
  }
  return splits;
}

export function prepareMapSearchQuery(rawQuery: string): MapSearchQuery | null {
  const text = normaliseMapSearchText(rawQuery);
  if (!text) return null;
  return {
    text,
    wholeWords: ` ${text} `,
    wordPrefix: text.includes(" ") ? null : ` ${text}`,
    compact: compactName(text),
    nameThenRest: nameThenRest(text),
  };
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

export function mapSearchNameTierForQuery(labels: readonly string[], query: MapSearchQuery): NameTier {
  return mapSearchPreparedNameTier(prepareMapSearchNames(labels), query);
}

export function mapSearchNameTier(labels: readonly string[], rawQuery: string): NameTier {
  const query = prepareMapSearchQuery(rawQuery);
  return query ? mapSearchNameTierForQuery(labels, query) : null;
}
