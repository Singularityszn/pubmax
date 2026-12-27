import { beerNamed, type Beer } from "@/lib/beers";
import type { CheaperNearbyEvidence } from "@/lib/cheaperNearby";
import type { DrinkCategory } from "@/lib/drinks";
import { haversineKm } from "@/lib/haversine";
import { getNightAreasForCity, type NightArea } from "@/lib/nightAreas";
import { pintPriceCapFigure } from "@/lib/pintPriceCaps";
import { normalizeSearchText, trimTypedSearch } from "@/lib/textSlug";
import { hasPintPriceCap, NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import { isNonPublicVenue } from "@/lib/venueKindFilters";
import type { Filters, Venue } from "@/lib/venues";

// A search is a view of the map, never a change to it. A drink word borrows
// that drink until the query clears. "Under" excludes the limit and
// "up to" includes it.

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
const SERVE_WORDS = new Set(["a", "of", "glass"]);

// Words that ask for a price. Beside one, "the" names nothing either.
const PINT_WORDS = new Set(["beer", "beers", "cheap", "cheapest", "pint", "pints"]);

const PLACE_JOINS = new Set(["in", "near", "around"]);

// A place's own name for "cheapest pint in soho". London is the whole map.
const LONDON_AREAS = new Map<string, NightArea | null>(getNightAreasForCity("london").flatMap((area) =>
  [area.name, ...area.aliases].map((label) => [normalizeSearchText(label), area] as const)));
LONDON_AREAS.set("london", null);

function priceLimitPattern(symbol: "£?" | "€") {
  return new RegExp(String.raw`(?:^|\s)(?:(under|below|less than|up to|max(?:imum)?)\s*${symbol}\s*(\d{1,3}(?:\.\d{1,2})?)|${symbol}(\d{1,3}(?:\.\d{1,2})?)\s+or less)(?=\s|$)`, "i");
}
const PRICE_LIMIT = priceLimitPattern("£?");
const EURO_LIMIT = priceLimitPattern("€");

/** "7 euros" is the amount "€7". A bare number stays in pounds. */
function withEuroSign(text: string): string {
  return text.replace(/(?<![\d.])(\d{1,3}(?:\.\d{1,2})?)\s*(?:euros?|eur)(?=\s|$)/gi, "€$1");
}

function limitKind(word?: string): "under" | "up to" {
  return word === "under" || word === "below" || word === "less than" ? "under" : "up to";
}

export type SearchPriceLimit = { kind: "under" | "up to"; gbp: number };

export function matchesSearchLimit(gbp: number, limit: SearchPriceLimit): boolean {
  return limit.kind === "under" ? gbp < limit.gbp : gbp <= limit.gbp;
}

/** The picker includes its last penny. "Under £6" stops at £5.99. */
export function searchBudgetPence(limit: SearchPriceLimit | null, chosen: number | null): number | null {
  if (!limit) return chosen;
  const pence = Math.round(limit.gbp * 100) - (limit.kind === "under" ? 1 : 0);
  return chosen === null ? pence : Math.min(chosen, pence);
}

function pintLimit(view: MapSearchView): SearchPriceLimit | null {
  return view.drink && view.drink !== "beer" ? null : view.priceLimit;
}

export function pintBudgetPence(query: string, maxPrice: number, scope: "selected" | "base" = "selected"): number | null {
  const chosen = hasPintPriceCap(maxPrice) ? Math.round(maxPrice * 100) : null;
  const view = readMapSearchView(query);
  if (scope === "base" && (view.beer || view.style || (view.drink && view.drink !== "beer"))) return chosen;
  return view.style ? chosen : searchBudgetPence(pintLimit(view), chosen);
}

export function pintBudgetForControls({ query, maxPrice }: Filters, scope: "selected" | "base" = "selected"): number | null {
  const pence = pintBudgetPence(query, maxPrice, scope);
  return pence === null ? null : pence / 100;
}

/** A new price choice replaces the typed one, keeping the drink and place. */
export function withPintBudget(current: Filters, maxPrice: number | null): Filters {
  const view = readMapSearchView(current.query);
  const limit = pintLimit(view);
  // A selected £5.99 may represent "under £6". A stored dial value rounds to 10p.
  if (!view.style && limit && pintBudgetForControls(current) === maxPrice) return current;
  return { ...current, maxPrice: maxPrice ?? NO_PINT_PRICE_CAP, query: limit ? withoutSearchLimit(current.query) : current.query };
}

export function withoutSearchLimit(query: string): string {
  if (!readMapSearchView(query).priceLimit) return query;
  return trimTypedSearch(query).replace(/\s+/g, " ").replace(PRICE_LIMIT, " ").trim().replace(/\s+/g, " ");
}

export function searchLimitLabel(limit: SearchPriceLimit): string {
  return `${limit.kind} ${pintPriceCapFigure(limit.gbp)}`;
}

export type MapSearchView = {
  /** The query, normalised, without the price phrase. */
  text: string;
  /** The words left to match a pub, area or pint name on. Empty for a drink or price question. */
  nameText: string;
  /** The drink a drink word borrows, or null. */
  drink: DrinkCategory | null;
  /** The one beer the query names, alone or before a place. */
  beer: Beer | null;
  /** "cheapest pint": a price question that names no drink. */
  anyPint: boolean;
  /** A style calls for a choice of beers. It has no single price. */
  style?: string;
  /** The London area a pint question is about. A pub's position puts it there, never its name. */
  area: NightArea | null;
  /** A London-wide question has no area but still asks for London prices. */
  priceCity?: "london";
  priceLimit: SearchPriceLimit | null;
};

type Question = Pick<MapSearchView, "nameText" | "drink" | "beer" | "anyPint" | "style">;

function readQuestion(typed: readonly string[], hasAreaOrLimit = false): Question {
  const asksPrice = typed.some((word) => PINT_WORDS.has(word));
  const unnamed = asksPrice || hasAreaOrLimit ? typed.filter((word) => word !== "the") : typed;
  const beer = beerNamed(unnamed.filter((word) => !SERVE_WORDS.has(word) && !PINT_WORDS.has(word)).join(" "));
  const drinkWord = typed.find((word) => SEARCH_DRINK_WORDS.has(word));
  const namesNothing = beer !== null || unnamed.every((word) =>
    SEARCH_DRINK_WORDS.has(word) || SERVE_WORDS.has(word) || PINT_WORDS.has(word));
  // "cheapest pint" names no drink, so it asks for the pint every pin prints.
  const anyPint = namesNothing && asksPrice && !beer && !drinkWord;
  const style = namesNothing && !beer && drinkWord && drinkWord !== "guinness" && SEARCH_DRINK_WORDS.get(drinkWord) === "beer"
    ? drinkWord : undefined;
  return {
    ...(style && { style }),
    nameText: namesNothing ? "" : typed.filter((word) => !SEARCH_DRINK_WORDS.has(word)).join(" "),
    drink: beer || anyPint ? "beer" : drinkWord ? (SEARCH_DRINK_WORDS.get(drinkWord) ?? null) : null,
    beer,
    anyPint,
  };
}

/** "guinness in soho", "cheap pint camden": a named beer or pint question, then the London area it is about. */
function readAreaQuestion(words: readonly string[], hasLimit: boolean): (Question & Pick<MapSearchView, "area" | "priceCity">) | null {
  for (let split = 1; split < words.length; split += 1) {
    const place = words.slice(split).join(" ");
    const area = LONDON_AREAS.get(place);
    if (area === undefined) continue;
    const asked = words.slice(0, PLACE_JOINS.has(words[split - 1]!) ? split - 1 : split);
    if (!asked.length && !hasLimit) continue;
    const question = readQuestion(asked.length ? asked : ["pint"], true);
    const asksForPint = asked.some((word) => PINT_WORDS.has(word));
    if (question.nameText) continue;
    if (!question.beer && !question.style && !question.anyPint && !(asksForPint && question.drink === "wine")) continue;
    return { ...question, nameText: area ? place : "", area, priceCity: "london" };
  }
  return null;
}

export function readMapSearchView(query: string): MapSearchView {
  const normalised = normalizeSearchText(withEuroSign(trimTypedSearch(query)));
  const price = PRICE_LIMIT.exec(normalised);
  const gbp = Number(price?.[2] ?? price?.[3]);
  const text = price && gbp > 0 ? normalizeSearchText(normalised.replace(price[0], " ")) : normalised;
  const words = text ? text.split(" ") : [];
  return {
    text,
    area: null,
    ...(readAreaQuestion(words, gbp > 0) ?? readQuestion(words, gbp > 0)),
    priceLimit: gbp > 0 ? { kind: limitKind(price?.[1]), gbp } : null,
  };
}

/** A nearby pint or a pint in the current place can use the map's local prices. */
export function isLocalPintSearch(view: MapSearchView, place: string | undefined, beer?: Beer): boolean {
  if (view.priceCity || view.style || (view.drink && view.drink !== "beer")) return false;
  const name = place && normalizeSearchText(place);
  const words = view.text ? view.text.split(" ") : [];
  if (view.text === "near me" || view.text.endsWith(" near me")) {
    words.splice(-2);
  } else if (name && (view.text === name || view.text.endsWith(" " + name))) {
    words.splice(-name.split(" ").length);
    if (PLACE_JOINS.has(words.at(-1) ?? "")) words.pop();
  }
  if (beer) return readQuestion(words).beer?.id === beer.id;
  return words.length ? readQuestion(words).anyPint : view.priceLimit !== null;
}

type LocalRow = { pub: { address: string; lat: number; lng: number } };

// A search reads every pub in view on each change, so each address is split once.
const addressParts = new WeakMap<LocalRow["pub"], readonly string[]>();

function partsOf(pub: LocalRow["pub"]) {
  let parts = addressParts.get(pub);
  if (!parts) addressParts.set(pub, parts = pub.address.split(",").map(normalizeSearchText));
  return parts;
}

const addressIncludesTown = (pub: LocalRow["pub"], town: string) => partsOf(pub).includes(town);

const HOUSE_NUMBER = /^\d+[a-z]?(?:\s*[-–/;]\s*\d+[a-z]?)*$/;
const POSTCODE = /^(?:[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}|[a-z]\d{2}\s*[a-z\d]{4})$/;
const STREET = /(?:^| )(?:street|road|lane|avenue|way|row|square|terrace|drive|close|quay|st|rd)$/;

/** An address that gives a street at most. One that names another town is in that town. */
const stopsAtStreet = (pub: LocalRow["pub"]) =>
  partsOf(pub).filter((part) => part && !HOUSE_NUMBER.test(part) && !POSTCODE.test(part)).length <= 1;

// About a kilometre. A neighbour is looked for in a pub's own square and the eight around it.
const TOWN_GRID = 100;
const townSquare = ({ lat, lng }: LocalRow["pub"], dLat = 0, dLng = 0) => `${Math.floor(lat * TOWN_GRID) + dLat}_${Math.floor(lng * TOWN_GRID) + dLng}`;

/**
 * The pubs in a town. A whole address part names it. A mapped address that stops at the street
 * is in the town when most of its three nearest pubs name it, so the next town along stays out.
 */
function rowsInTown<T extends LocalRow>(rows: readonly T[], town: string): T[] {
  const named = new Set(rows.filter(({ pub }) => addressIncludesTown(pub, town)));
  if (!named.size || named.size === rows.length) return [...named];
  const squares = Map.groupBy(rows, ({ pub }) => townSquare(pub));
  const around = (pub: LocalRow["pub"]) => [-1, 0, 1].flatMap((dLat) => [-1, 0, 1].flatMap((dLng) => squares.get(townSquare(pub, dLat, dLng)) ?? []));
  const namedSquares = new Set([...named].map(({ pub }) => townSquare(pub)));
  const nearTown = (pub: LocalRow["pub"]) => [-1, 0, 1].some((dLat) => [-1, 0, 1].some((dLng) => namedSquares.has(townSquare(pub, dLat, dLng))));
  return rows.filter((row) => {
    if (named.has(row)) return true;
    if (!nearTown(row.pub) || !stopsAtStreet(row.pub)) return false;
    const near = around(row.pub)
      .filter((other) => other !== row)
      .map((other) => ({ other, km: haversineKm([row.pub.lng, row.pub.lat], [other.pub.lng, other.pub.lat]) }))
      .sort((a, b) => a.km - b.km).slice(0, 3);
    return near.filter(({ other }) => named.has(other)).length >= 2;
  });
}

/** The town a search ends with: the words after "in", or its last words when a pub in view has that town. */
function typedTown(words: readonly string[], rows: readonly LocalRow[]): string | null {
  const join = words.findIndex((word) => PLACE_JOINS.has(word));
  if (join >= 0) return join === words.length - 1 ? null : words.slice(join + 1).join(" ");
  for (let length = Math.min(3, words.length - 1); length > 0; length -= 1) {
    const town = words.slice(-length).join(" ");
    if (HOUSE_NUMBER.test(town)) continue;
    // "Dublin Road" is a street. Street in Somerset is a town: an address gives it after its street.
    const afterStreet = STREET.test(town);
    if (rows.some(({ pub }) => {
      const at = partsOf(pub).indexOf(town);
      return afterStreet ? partsOf(pub).slice(0, Math.max(at, 0)).some((part) => part && !HOUSE_NUMBER.test(part)) : at >= 0;
    })) return town;
  }
  return null;
}

/** After a pan the arrival name may be absent. A whole address part can confirm the town. */
export function localPintSearchRows<T extends LocalRow>(
  view: MapSearchView, place: string | undefined, rows: readonly T[], beer?: Beer,
): readonly T[] | null {
  if (isLocalPintSearch(view, undefined, beer)) return rows;
  const arrival = place && normalizeSearchText(place);
  if (arrival && isLocalPintSearch(view, arrival, beer)) return rowsInTown(rows, arrival);
  const town = typedTown(view.text.split(" "), rows);
  if (!town || !isLocalPintSearch(view, town, beer)) return null;
  const local = rowsInTown(rows, town);
  return local.length ? local : null;
}

export type EuroLimit = { kind: "under" | "up to"; cents: number; without: string };

export function localPriceSearch<T extends LocalRow>(
  view: MapSearchView, place: string | undefined, rows: readonly T[], query = view.text,
) {
  const euro = EURO_LIMIT.exec(view.text);
  const cents = Math.round(Number(euro?.[2] ?? euro?.[3]) * 100);
  if (euro && (view.priceLimit || cents <= 0)) return null;
  const without = euro ? withEuroSign(trimTypedSearch(query)).replace(/\s+/g, " ").replace(EURO_LIMIT, " ").trim().replace(/\s+/g, " ") : view.text;
  const euroLimit: EuroLimit | null = euro ? { kind: limitKind(euro[1]), cents, without } : null;
  const order = euro ? readMapSearchView(without || "pint") : view;
  if (order.priceCity) return null;
  const words = order.text.split(" ");
  const join = words.findIndex((word) => PLACE_JOINS.has(word));
  const arrival = place ? normalizeSearchText(place) : null;
  const typed = join > 0 ? null : typedTown(words, rows);
  // "Guinness Old Glossop" at Glossop is Old Glossop. "Guinness Kingston upon Hull" at Kingston upon Hull is not Hull.
  const wider = arrival && typed && order.text.endsWith(" " + arrival) && arrival.split(" ").length > typed.split(" ").length;
  const town = wider ? arrival : typed ?? arrival;
  const split = join > 0 ? join : town && order.text.endsWith(" " + town) ? words.length - town.split(" ").length : 0;
  const beer = order.beer ?? (split > 0 ? readQuestion(words.slice(0, split)).beer : null);
  const local = localPintSearchRows(order, place, rows, beer ?? undefined);
  return local ? { rows: local, beer, euroLimit } : null;
}

/** A place on its own matches pub names. Keep the pint question to retain the area. */
export function pintQuestion(view: MapSearchView, label: string): string {
  const { area, nameText, priceLimit } = view;
  const place = area && (area.aliases.find((name) => normalizeSearchText(name) === nameText) ?? area.name);
  return [label, place && `in ${place}`, priceLimit && searchLimitLabel(priceLimit)].filter(Boolean).join(" ");
}

export function inSearchArea(at: [number, number], area: NightArea): boolean {
  return haversineKm(at, [area.centre.lng, area.centre.lat]) <= area.radiusKm;
}

// The map dims other pins. Its comparison must leave those pubs out altogether.
export function namedBeerList(
  venues: Venue[],
  query: string,
  prices: ReadonlyMap<string, { priceGbp: number }>,
): Venue[] {
  const { area, priceLimit } = readMapSearchView(query);
  if (!area && !priceLimit) return venues;
  return venues.filter((venue) => {
    if (area && !inSearchArea([venue.longitude, venue.latitude], area)) return false;
    if (!priceLimit) return true;
    const price = prices.get(venue.id);
    return price !== undefined && matchesSearchLimit(price.priceGbp, priceLimit);
  });
}

/** A bare drink matches the whole city, so only a place or a price answer moves the camera. */
export function searchMovesCamera(view: MapSearchView): boolean {
  return view.nameText !== "" || (!view.style && view.priceLimit !== null);
}

/** The query with its drink words taken out, so a drink the reader picks wins. */
export function withoutSearchDrinkWords(query: string): string {
  const { drink, nameText, text, area } = readMapSearchView(query);
  if (!drink) return query;
  const words = query.trim().split(/\s+/);
  if (area) {
    // Only the last Camden is the place in "Camden Hells in Camden".
    const prefix = text.slice(0, -nameText.length).trim().split(" ");
    return words.filter((word) => {
      if (normalizeSearchText(word) !== prefix[0]) return true;
      prefix.shift();
      return false;
    }).join(" ");
  }
  const place = new Set(nameText.split(" "));
  const dropped = new Set(text.split(" ").filter((word) => !place.has(word)));
  return words.filter((word) => !dropped.has(normalizeSearchText(trimTypedSearch(word)))).join(" ");
}

type EvidenceFor = (venue: Venue) => CheaperNearbyEvidence | null;

export type SearchPriceResult = { venue: Venue; evidence: CheaperNearbyEvidence };

type SearchAnswerMode = "none" | "name" | "drink" | "beer" | SearchPriceLimit;

// The name filter has already run. Typing another letter that keeps the same
// matches must not give the canvas a new set of ids and rebuild every pin.
export function searchAnswerMode(view: MapSearchView): SearchAnswerMode {
  if (view.style) return "none";
  if (view.priceLimit !== null) return view.priceLimit;
  if (!view.text) return "none";
  if (view.beer) return "beer";
  return view.drink !== null && (!view.nameText || view.area) ? "drink" : "name";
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

  const cap = typeof mode === "object" ? mode : null;
  const matches: Venue[] = cap === null ? venues : [];
  const matchIds = new Set<string>();
  const rows: SearchPriceResult[] = [];
  for (const venue of venues) {
    if (mode !== "name" && isNonPublicVenue(venue)) continue;
    const evidence = mode === "name" ? null : evidenceFor(venue);
    if (cap !== null) {
      if (!evidence || !matchesSearchLimit(evidence.priceGbp, cap)) continue;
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
