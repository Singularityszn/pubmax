import { BEERS, type Beer } from "@/lib/beers";
import type { CheaperNearbyEvidence } from "@/lib/cheaperNearby";
import type { DrinkCategory } from "@/lib/drinks";
import { normalizeSearchText } from "@/lib/textSlug";
import type { Venue } from "@/lib/venues";

// A search is a view of the map, never a change to it. A drink word borrows
// that drink for as long as it is in the query, and "under £N" narrows to the
// pubs with a dated price strictly below N. Clearing the query gives the
// reader's own drink back because nothing was ever written.

const SEARCH_DRINK_WORDS: ReadonlyMap<string, DrinkCategory> = new Map([
  ["guinness", "beer"],
  ["stout", "beer"],
  ["ale", "beer"],
  ["bitter", "beer"],
  ["ipa", "beer"],
  ["cider", "beer"],
  ["lager", "beer"],
  ["wine", "wine"],
]);

// Words that say how a drink is served, not where.
const SERVE_WORDS = new Set(["a", "of", "pint", "pints", "glass", "cheap", "cheapest"]);

/** The beer a query names and nothing else. "camden" is a place before it is a lager. */
function namedBeer(words: readonly string[]): Beer | null {
  const name = words.filter((word) => !SERVE_WORDS.has(word)).join(" ");
  if (!name || name === "camden") return null;
  return BEERS.find((beer) => [beer.label, ...(beer.aliases ?? [])].some((label) => normalizeSearchText(label) === name)) ?? null;
}

const UNDER_PRICE = /(?:^|\s)(?:under|below)\s*£?\s*(\d{1,3}(?:\.\d{1,2})?)(?=\s|$)/;

export type MapSearchView = {
  /** The query, normalised, without the price phrase. */
  text: string;
  /** The words left to match a pub, area or pint name on. Empty for a drink or price question. */
  nameText: string;
  /** The drink a drink word borrows, or null. */
  drink: DrinkCategory | null;
  /** The one beer the query names, when it names nothing else. */
  beer: Beer | null;
  /** "under £N": a price must be strictly below this. */
  underGbp: number | null;
};

export function readMapSearchView(query: string): MapSearchView {
  const normalised = normalizeSearchText(query);
  const under = UNDER_PRICE.exec(normalised);
  const cap = under ? Number(under[1]) : null;
  const text = normalizeSearchText(under ? normalised.replace(under[0], " ") : normalised);
  const words = text ? text.split(" ") : [];
  const beer = namedBeer(words);
  const drinkWord = words.find((word) => SEARCH_DRINK_WORDS.has(word));
  return {
    text,
    nameText: beer || words.filter((word) => !SEARCH_DRINK_WORDS.has(word) && !SERVE_WORDS.has(word)).length === 0
      ? ""
      : words.filter((word) => !SEARCH_DRINK_WORDS.has(word)).join(" "),
    drink: beer ? "beer" : drinkWord ? (SEARCH_DRINK_WORDS.get(drinkWord) ?? null) : null,
    beer,
    underGbp: cap !== null && cap > 0 ? cap : null,
  };
}

/** A bare drink matches the whole city, so only a place or a price answer moves the camera. */
export function searchMovesCamera(view: MapSearchView): boolean {
  return view.nameText !== "" || view.underGbp !== null;
}

/** The query with its drink words taken out, so a drink the reader picks wins. */
export function withoutSearchDrinkWords(query: string): string {
  const { beer, text } = readMapSearchView(query);
  const beerWords = new Set(beer ? text.split(" ") : []);
  return query
    .split(/\s+/)
    .filter((word) => word && !SEARCH_DRINK_WORDS.has(word.toLowerCase()) && !beerWords.has(normalizeSearchText(word)))
    .join(" ");
}

type EvidenceFor = (venue: Venue) => CheaperNearbyEvidence | null;

export type SearchPriceResult = { venue: Venue; evidence: CheaperNearbyEvidence };

type SearchAnswerMode = "none" | "name" | "drink" | "beer" | number;

// The name filter has already run. Typing another letter that keeps the same
// matches must not give the canvas a new set of ids and rebuild every pin.
export function searchAnswerMode(view: MapSearchView): SearchAnswerMode {
  if (view.underGbp !== null) return view.underGbp;
  if (!view.text) return "none";
  if (view.beer) return "beer";
  return view.drink !== null && !view.nameText ? "drink" : "name";
}

/** Read each price once for the pins, the camera and the cheapest results. */
export function mapSearchAnswer(
  venues: Venue[],
  mode: SearchAnswerMode,
  evidenceFor: EvidenceFor,
  limit = 6,
): {
  matches: Venue[];
  matchIds: ReadonlySet<string> | null;
  priceRows: SearchPriceResult[] | null;
} {
  if (mode === "none") return { matches: venues, matchIds: null, priceRows: null };

  const cap = typeof mode === "number" ? mode : null;
  const matches: Venue[] = cap === null ? venues : [];
  const matchIds = new Set<string>();
  const rows: SearchPriceResult[] = [];
  for (const venue of venues) {
    const evidence = mode === "name" ? null : evidenceFor(venue);
    if (cap !== null) {
      if (!evidence || !(evidence.priceGbp < cap)) continue;
      matches.push(venue);
    }
    matchIds.add(venue.id);
    if (evidence) rows.push({ venue, evidence });
  }

  // One beer lights the pubs with a price for it. With none, no pin dims.
  if (mode === "beer" && rows.length > 0) {
    matchIds.clear();
    for (const { venue } of rows) matchIds.add(venue.id);
  }

  // An empty cap has an explicit empty answer. An unpriced drink falls back
  // to the name results, and its unpriced pins stay bright.
  const priceRows = cap === null && rows.length === 0
    ? null
    : rows.sort((left, right) => left.evidence.priceGbp - right.evidence.priceGbp).slice(0, limit);
  return { matches, matchIds, priceRows };
}
