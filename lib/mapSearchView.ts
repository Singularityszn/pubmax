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

const UNDER_PRICE = /(?:^|\s)(?:under|below)\s*£?\s*(\d{1,3}(?:\.\d{1,2})?)(?=\s|$)/;

export type MapSearchView = {
  /** The query, normalised, without the price phrase. */
  text: string;
  /** The words left to match a pub, area or pint name on. Empty for a drink or price question. */
  nameText: string;
  /** The drink a drink word borrows, or null. */
  drink: DrinkCategory | null;
  /** "under £N": a price must be strictly below this. */
  underGbp: number | null;
};

export function readMapSearchView(query: string): MapSearchView {
  const normalised = normalizeSearchText(query);
  const under = UNDER_PRICE.exec(normalised);
  const cap = under ? Number(under[1]) : null;
  const text = normalizeSearchText(under ? normalised.replace(under[0], " ") : normalised);
  const words = text ? text.split(" ") : [];
  const drinkWord = words.find((word) => SEARCH_DRINK_WORDS.has(word));
  return {
    text,
    nameText: words.filter((word) => !SEARCH_DRINK_WORDS.has(word) && !SERVE_WORDS.has(word)).length === 0
      ? ""
      : words.filter((word) => !SEARCH_DRINK_WORDS.has(word)).join(" "),
    drink: drinkWord ? (SEARCH_DRINK_WORDS.get(drinkWord) ?? null) : null,
    underGbp: cap !== null && cap > 0 ? cap : null,
  };
}

/** A bare drink matches the whole city, so only a place or a price answer moves the camera. */
export function searchMovesCamera(view: MapSearchView): boolean {
  return view.nameText !== "" || view.underGbp !== null;
}

/** The query with its drink words taken out, so a drink the reader picks wins. */
export function withoutSearchDrinkWords(query: string): string {
  return query
    .split(/\s+/)
    .filter((word) => word && !SEARCH_DRINK_WORDS.has(word.toLowerCase()))
    .join(" ");
}

type EvidenceFor = (venue: Venue) => CheaperNearbyEvidence | null;

function underCap(evidence: CheaperNearbyEvidence | null, cap: number | null): boolean {
  return cap === null || (evidence !== null && evidence.priceGbp < cap);
}

export type SearchPriceResult = { venue: Venue; evidence: CheaperNearbyEvidence };

/**
 * The answer to a drink or price question: priced pubs, cheapest first, each
 * strictly under the cap, among the pubs the name text keeps. Null for a name
 * search, which keeps its own results, and for a drink nobody has priced.
 */
export function searchPriceResults(
  venues: readonly Venue[],
  view: MapSearchView,
  evidenceFor: EvidenceFor,
  limit = 6,
): SearchPriceResult[] | null {
  // A cap always asks about price. A drink word asks only when it is the whole query.
  if (view.underGbp === null && (view.nameText || view.drink === null)) return null;
  const rows: SearchPriceResult[] = [];
  for (const venue of venues) {
    const evidence = evidenceFor(venue);
    if (evidence && underCap(evidence, view.underGbp)) rows.push({ venue, evidence });
  }
  // With no cap and no priced pub, there is nothing to answer: the name
  // results ("Gordon's Wine Bar") speak instead of an empty list.
  if (rows.length === 0 && view.underGbp === null) return null;
  return rows.sort((left, right) => left.evidence.priceGbp - right.evidence.priceGbp).slice(0, limit);
}

/**
 * The pubs a search answers with: the matches, less any the cap rejects. A
 * name search keeps its matches as they are.
 */
export function searchViewMatches(venues: Venue[], view: MapSearchView, evidenceFor: EvidenceFor): Venue[] {
  if (view.underGbp === null) return venues;
  return venues.filter((venue) => underCap(evidenceFor(venue), view.underGbp));
}

/** The pins a search answers with. Null with no query, so nothing is dimmed. */
export function searchViewMatchIds(
  venues: readonly Venue[],
  view: MapSearchView,
  evidenceFor: EvidenceFor,
): ReadonlySet<string> | null {
  if (!view.text && view.underGbp === null) return null;
  const ids = new Set<string>();
  for (const venue of venues) {
    if (underCap(view.underGbp === null ? null : evidenceFor(venue), view.underGbp)) ids.add(venue.id);
  }
  return ids;
}
