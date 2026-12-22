import { beerNamed, type Beer } from "@/lib/beers";
import type { CheaperNearbyEvidence } from "@/lib/cheaperNearby";
import type { DrinkCategory } from "@/lib/drinks";
import { nightAreasNamed, type NightArea } from "@/lib/nightAreas";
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

const PLACE_JOIN = /^(?:in|near|around)\s+/;
const PINT_WORDS = new Set(["cheap", "cheapest", "pint", "pints"]);

const UNDER_PRICE = /(?:^|\s)(?:under|below)\s*£?\s*(\d{1,3}(?:\.\d{1,2})?)(?=\s|$)/;

export type MapSearchView = {
  /** The query, normalised, without the price phrase. */
  text: string;
  /** The words left to match a pub, area or pint name on. Empty for a drink or price question. */
  nameText: string;
  /** The drink a drink word borrows, or null. */
  drink: DrinkCategory | null;
  /** The one beer the query names, alone or before a place ("guinness in soho" needs a price word). */
  beer: Beer | null;
  /** "cheapest pint": a price question that names no drink. */
  anyPint: boolean;
  /** The night areas a pint question is about. A pub's position puts it in one, never its name. */
  areas: readonly NightArea[];
  /** "under £N": a price must be strictly below this. */
  underGbp: number | null;
};

export function readMapSearchView(query: string): MapSearchView {
  const normalised = normalizeSearchText(query);
  const under = UNDER_PRICE.exec(normalised);
  const cap = under ? Number(under[1]) : null;
  const text = normalizeSearchText(under ? normalised.replace(under[0], " ") : normalised);
  const words = text ? text.split(" ") : [];
  const placed = placeQuestion(words);
  if (placed) return { ...placed, text, underGbp: cap !== null && cap > 0 ? cap : null };
  const beer = beerNamed(words.filter((word) => !SERVE_WORDS.has(word)).join(" "));
  const drinkWord = words.find((word) => SEARCH_DRINK_WORDS.has(word));
  const namesNothing = beer !== null || words.every((word) => SEARCH_DRINK_WORDS.has(word) || SERVE_WORDS.has(word));
  // "cheapest pint" names no drink, so it asks for the pint every pin prints.
  const pint = namesNothing && words.some((word) => PINT_WORDS.has(word)) ? "beer" : null;
  return {
    text,
    nameText: namesNothing ? "" : words.filter((word) => !SEARCH_DRINK_WORDS.has(word)).join(" "),
    drink: beer ? "beer" : drinkWord ? (SEARCH_DRINK_WORDS.get(drinkWord) ?? null) : pint,
    beer,
    areas: [],
    anyPint: pint !== null && !drinkWord && !beer,
    underGbp: cap !== null && cap > 0 ? cap : null,
  };
}

/** "cheapest guinness in soho" and "cheap pint camden": a pint question, then the place it is about. */
function placeQuestion(words: string[]): MapSearchView | null {
  for (let split = 1; split < words.length; split += 1) {
    const asked = words.slice(0, split);
    if (!asked.some((word) => PINT_WORDS.has(word))) continue;
    const rest = words.slice(split).join(" ");
    const nameText = rest.replace(PLACE_JOIN, "");
    const areas = nightAreasNamed(nameText);
    if (areas.length === 0 && nameText === rest) continue;
    const question = readMapSearchView(asked.join(" "));
    if (!question.nameText) return { ...question, nameText, areas };
  }
  return null;
}

/** A bare drink matches the whole city, so only a place or a price answer moves the camera. */
export function searchMovesCamera(view: MapSearchView): boolean {
  return view.nameText !== "" || view.underGbp !== null;
}

/** The query with its drink words taken out, so a drink the reader picks wins. */
export function withoutSearchDrinkWords(query: string): string {
  const { drink, nameText, text } = readMapSearchView(query);
  if (!drink) return query;
  const place = new Set(nameText.split(" "));
  const dropped = new Set(text.split(" ").filter((word) => !place.has(word)));
  return query.split(/\s+/).filter((word) => word && !dropped.has(normalizeSearchText(word))).join(" ");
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
  return view.drink !== null && (!view.nameText || view.anyPint || view.areas.length > 0) ? "drink" : "name";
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
