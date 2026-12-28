import { beerPintServing, effectiveBeerServing } from "@/lib/beerPintServing";
import { comparisonBeerName } from "@/lib/beers";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";
import type { DrinkCategory } from "@/lib/drinks";
import { categoryLabel, DRINK_CATEGORIES, isDrinkCategory } from "@/lib/drinks";
import { isRecord } from "@/lib/isRecord";
import { priceStandingFor } from "@/lib/priceTier";
import { observationOrderOf } from "@/lib/priceObservationDate";

export const PUB_COMPARISON_MAX_VENUES = 3;
export const PUB_COMPARISON_MAX_LINES = 10;
export const PUB_COMPARISON_MAX_QUANTITY = 12;
const DRINK_LABEL_MAX = 160;
const SERVING_MAX = 40;

export type PubComparisonOrderLine = {
  category: DrinkCategory;
  drinkLabel: string;
  serving: string;
  quantity: number;
  alternativeLabel?: string;
};
export type PubComparisonRequest = {
  venueIds: string[];
  order: PubComparisonOrderLine[];
  meetingPointId?: string;
};
export type PubComparisonEvidence = {
  category: DrinkCategory;
  drinkLabel: string;
  serving: string | null;
  pricePence: number;
  sourceClass: "listed";
  sourceKind: "directory" | "site-harvest" | "drink-price-update" | "listing-site";
  sourceUrl: string | null;
  publisher: string | null;
  date: string | null;
  dateMeaning: "source-read";
  eligible: boolean;
};
type PubComparisonVenue = {
  id: string;
  name: string;
  address: string | null;
  borough: string;
};
export type PubComparisonWalk = {
  status: "routed" | "unavailable" | "not-requested";
  minutes: number | null;
  method: "ors" | null;
  /** All durations use the same walking pace over the routed street length. */
  timing: "shared-walking-pace" | null;
};
export type PubComparisonVenueInput = PubComparisonVenue & {
  evidence: PubComparisonEvidence[];
  mapHref: string;
  readUnavailable?: boolean;
};
type PubComparisonItem = {
  requested: PubComparisonOrderLine;
  substituted?: true;
  status: "matched" | "missing";
  evidence: PubComparisonEvidence | null;
  reason: string | null;
  lineTotalPence: number | null;
};
export type PubComparisonResultVenue = PubComparisonVenue & {
  items: PubComparisonItem[];
  readUnavailable?: boolean;
  knownSubtotalPence: number;
  totalPence: number | null;
  walk: PubComparisonWalk;
  mapHref: string;
};
export type PubComparisonResponse = {
  status: "ready";
  venues: PubComparisonResultVenue[];
  completeVenueCount: number;
  meetingPoint: { id: string; name: string } | null;
};
export type PubComparisonDrink = Pick<PubComparisonOrderLine, "category" | "drinkLabel" | "serving"> & { key: string };
export type PubComparisonSeed = { venueId: string; category: DrinkCategory; drinkLabel: string; serving?: string };
export type PubComparisonSeedResult = PubComparisonCatalogue & {
  request: PubComparisonRequest;
  prices?: Record<string, number | null>;
};
export type NearbyPubComparisonRequest = {
  request: PubComparisonRequest;
  excludedVenueIds: string[];
  budgetPence?: number;
  sort?: "distance";
};
export type NearbyPubComparisonResult = {
  origin: PubComparisonResultVenue;
  venues: (PubComparisonResultVenue & { distanceKm: number })[];
};
export type PubComparisonCatalogue = {
  status: "ready";
  origin?: { lat: number; lng: number };
  venues: PubComparisonVenue[];
  drinks: PubComparisonDrink[];
  meetingPoints: { id: string; name: string }[];
  coverage: "ready" | "partial";
};

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

export function parseNearbyPubComparisonRequest(value: unknown): NearbyPubComparisonRequest | null {
  if (!isRecord(value) || !onlyKeys(value, ["request", "excludedVenueIds", "budgetPence", "sort"])) return null;
  if (value.sort !== undefined && value.sort !== "distance") return null;
  const request = parsePubComparisonRequest(value.request);
  const excludedVenueIds = parseComparisonVenueIds(value.excludedVenueIds, true);
  if (!request || !excludedVenueIds || request.meetingPointId) return null;
  if (value.budgetPence !== undefined && (!Number.isSafeInteger(value.budgetPence)
    || (value.budgetPence as number) < 1 || (value.budgetPence as number) > 1_000_000)) return null;
  return { request, excludedVenueIds, ...(value.sort === "distance" ? { sort: value.sort } : {}),
    ...(typeof value.budgetPence === "number" ? { budgetPence: value.budgetPence } : {}) };
}
function text(value: unknown, max: number): string | null {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u001f<>]/.test(value)) return null;
  return value.trim().replace(/\s+/g, " ");
}

export function parsePubComparisonSeed(value: unknown): PubComparisonSeed | null {
  if (!isRecord(value) || !onlyKeys(value, ["venueId", "category", "drinkLabel", "serving"])) return null;
  const ids = parseComparisonVenueIds([value.venueId]);
  const drinkLabel = text(value.drinkLabel, DRINK_LABEL_MAX);
  const serving = value.serving === undefined ? undefined : text(value.serving, SERVING_MAX);
  if (!ids || !isDrinkCategory(value.category) || !drinkLabel || serving === null) return null;
  return { venueId: ids[0]!, category: value.category, drinkLabel, ...(serving ? { serving } : {}) };
}
function comparisonTextKey(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en-GB");
}

export function comparisonLabelKey(category: PubComparisonOrderLine["category"], label: string): string {
  const key = comparisonTextKey(category === "beer" ? comparisonBeerName(label) : label);
  return category === "beer" && key === "greene king abbot ale" ? "abbot ale" : key;
}

export function parseComparisonVenueIds(value: unknown, allowEmpty = false): string[] | null {
  if (!Array.isArray(value) || value.length > PUB_COMPARISON_MAX_VENUES || (!allowEmpty && value.length === 0)) return null;
  const ids: string[] = [];
  for (const id of value) {
    if (typeof id !== "string" || !/^[A-Za-z0-9:_-]{1,128}$/.test(id) || ids.includes(id)) return null;
    ids.push(id);
  }
  return ids;
}

export function acceptsSecondChoice(category: DrinkCategory): boolean {
  return category === "beer" || category === "soft-drink";
}

export function parsePubComparisonRequest(value: unknown): PubComparisonRequest | null {
  if (!isRecord(value) || !onlyKeys(value, ["venueIds", "order", "meetingPointId"])) return null;
  const venueIds = parseComparisonVenueIds(value.venueIds);
  if (!venueIds || !Array.isArray(value.order) || value.order.length < 1 || value.order.length > PUB_COMPARISON_MAX_LINES) return null;
  const order: PubComparisonOrderLine[] = [];
  const identities = new Set<string>();
  for (const raw of value.order) {
    if (!isRecord(raw) || !onlyKeys(raw, ["category", "drinkLabel", "serving", "quantity", "alternativeLabel"]) || !isDrinkCategory(raw.category)) return null;
    const drinkLabel = text(raw.drinkLabel, DRINK_LABEL_MAX);
    const serving = text(raw.serving, SERVING_MAX);
    if (!drinkLabel || !serving || !Number.isInteger(raw.quantity) || (raw.quantity as number) < 1 || (raw.quantity as number) > PUB_COMPARISON_MAX_QUANTITY) return null;
    const key = comparisonDrinkKey({ category: raw.category, drinkLabel, serving });
    if (identities.has(key)) return null;
    identities.add(key);
    const alternativeLabel = raw.alternativeLabel === undefined ? undefined : text(raw.alternativeLabel, DRINK_LABEL_MAX);
    if (alternativeLabel === null || (alternativeLabel && (!acceptsSecondChoice(raw.category)
      || comparisonLabelKey(raw.category, alternativeLabel) === comparisonLabelKey(raw.category, drinkLabel)))) return null;
    order.push({ category: raw.category, drinkLabel, serving, quantity: raw.quantity as number,
      ...(alternativeLabel ? { alternativeLabel } : {}) });
  }
  if (value.meetingPointId !== undefined && (typeof value.meetingPointId !== "string" || !/^[a-z0-9-]{1,80}$/.test(value.meetingPointId))) return null;
  return { venueIds, order, ...(typeof value.meetingPointId === "string" ? { meetingPointId: value.meetingPointId } : {}) };
}

type ComparisonMenuItem = Pick<PubComparisonEvidence, "category" | "drinkLabel" | "serving">;
const ESPRESSO_SIZE = /^(?:single|double) espresso$/;

function comparisonServingKey(row: ComparisonMenuItem, serving = row.serving): string {
  const key = comparisonTextKey(serving ?? "");
  if (key === "half pint" || (row.category === "soft-drink" && /^(?:1\/2|½) pint$/.test(key))) return "half";
  if (row.category === "coffee" && key === "cup") {
    const label = comparisonTextKey(row.drinkLabel);
    if (ESPRESSO_SIZE.test(label)) return label;
  }
  return key.replace(/(\d)\s+(ml|cl|l|oz)\b/g, "$1$2");
}

export function comparisonDrinkKey(drink: Pick<PubComparisonOrderLine, "category" | "drinkLabel" | "serving">): string {
  return JSON.stringify([drink.category, comparisonLabelKey(drink.category, drink.drinkLabel), comparisonServingKey(drink)]);
}

function namesComparisonDrink({ category, drinkLabel }: Pick<PubComparisonEvidence, "category" | "drinkLabel">): boolean {
  const name = namedComparisonDrinkKey(drinkLabel);
  return name !== null && name !== category && name !== comparisonTextKey(categoryLabel(category))
    && !/^house (?:red|white|ros[eé]|wine)(?: wine)?$/.test(name);
}

/** A label without a volume must not equate different bottles or glasses. */
function comparisonServingIsExplicit(row: ComparisonMenuItem, serving: string | null): serving is string {
  if (!serving) return false;
  const key = comparisonServingKey(row, serving);
  if (ESPRESSO_SIZE.test(key)) {
    const label = comparisonTextKey(row.drinkLabel);
    return row.category === "coffee" && (!ESPRESSO_SIZE.test(label) || label === key);
  }
  return /^(?:pint|half)$/.test(key)
    || /^(?:\d+(?:\.\d+)?\s*(?:ml|cl|l|oz))(?:\s+(?:bottle|can|glass|cup))?$/.test(key);
}

function evidenceServing(evidence: ComparisonMenuItem): string | null {
  return effectiveBeerServing(evidence.category, evidence.serving, evidence.drinkLabel);
}

export function comparisonEvidenceEligible(evidence: PubComparisonEvidence): boolean {
  const serving = evidenceServing(evidence);
  if (evidence.category === "beer" && serving !== null && comparisonServingKey(evidence, serving) === "pint"
    && !beerPintServing(evidence.category, serving, evidence.drinkLabel)) return false;
  if (!namesComparisonDrink(evidence) || !comparisonServingIsExplicit(evidence, serving) || !evidence.sourceUrl
    || !Number.isSafeInteger(evidence.pricePence) || evidence.pricePence <= 0 || evidence.pricePence > 100_000) return false;
  try {
    const url = new URL(evidence.sourceUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return false;
  } catch { return false; }
  return priceStandingFor({ listed: {
    priceGbp: evidence.pricePence / 100,
    sourceUrl: evidence.sourceUrl,
    observedAt: evidence.date ?? "",
  } }).standing === "listed";
}

function evidenceOrder(a: PubComparisonEvidence, b: PubComparisonEvidence) {
  return Number(b.eligible) - Number(a.eligible)
    || observationOrderOf(b.date) - observationOrderOf(a.date)
    || a.pricePence - b.pricePence;
}

export function currentComparisonPrices(rows: readonly PubComparisonEvidence[]) {
  const prices = new Map<string, PubComparisonEvidence>();
  for (const row of rows) {
    if (!row.eligible) continue;
    const serving = comparisonCatalogueServing(row);
    if (!serving) continue;
    const key = comparisonDrinkKey({ ...row, serving });
    const previous = prices.get(key);
    if (!previous || evidenceOrder(row, previous) < 0) prices.set(key, row);
  }
  return [...prices.values()].sort((a, b) => a.pricePence - b.pricePence);
}

function compareItem(requested: PubComparisonOrderLine, venue: PubComparisonVenueInput): PubComparisonItem {
  const label = comparisonLabelKey(requested.category, requested.drinkLabel);
  const sameDrink = venue.evidence.filter((row) => row.category === requested.category
    && comparisonLabelKey(row.category, row.drinkLabel) === label);
  const exact = sameDrink.map((row) => ({ ...row, serving: evidenceServing(row) }))
    .filter((row) => row.serving !== null && comparisonServingKey(row) === comparisonServingKey(requested))
    .map((row) => ({ ...row, eligible: comparisonEvidenceEligible(row) }))
    .sort(evidenceOrder);
  const evidence = exact[0] ?? null;
  if (evidence?.eligible) return { requested, status: "matched", evidence, reason: null, lineTotalPence: evidence.pricePence * requested.quantity };
  let reason = "This drink is not recorded for this pub.";
  if (venue.readUnavailable) reason = "Some price records could not be read.";
  else if (sameDrink.length && !exact.length) reason = sameDrink.every((row) => !row.serving)
    ? "Serving size is not recorded." : "Serving size does not match.";
  else if (evidence) {
    if (!comparisonServingIsExplicit(evidence, evidence.serving)) reason = "The serving label does not state a comparable size.";
    else reason = "No price available for this order.";
  }
  return { requested, status: "missing", evidence, reason, lineTotalPence: null };
}

/** Compare the requested order. Input order is retained, including incomplete pubs. */
export function comparePubOrders(request: PubComparisonRequest, venues: readonly PubComparisonVenueInput[]): PubComparisonResponse {
  const results = request.venueIds.map((id) => {
    const venue = venues.find((candidate) => candidate.id === id);
    if (!venue) throw new Error("Unknown comparison venue");
    const items = request.order.map((line): PubComparisonItem => {
      const first = compareItem(line, venue);
      if (first.status === "matched" || !line.alternativeLabel || venue.readUnavailable || !acceptsSecondChoice(line.category)) return first;
      const second = compareItem({ ...line, drinkLabel: line.alternativeLabel }, venue);
      if (second.status === "missing") return { ...first, reason: "Neither choice has a comparable price here." };
      return { ...second, requested: line, substituted: true };
    });
    const knownSubtotalPence = items.reduce((sum, line) => sum + (line.lineTotalPence ?? 0), 0);
    return {
      id: venue.id, name: venue.name, address: venue.address, borough: venue.borough,
      items, knownSubtotalPence,
      ...(venue.readUnavailable ? { readUnavailable: true } : {}),
      totalPence: items.every((line) => line.status === "matched") ? knownSubtotalPence : null,
      walk: { status: "not-requested", minutes: null, method: null, timing: null } as PubComparisonWalk,
      mapHref: venue.mapHref,
    };
  });
  return { status: "ready", venues: results, completeVenueCount: results.filter((venue) => venue.totalPence !== null).length, meetingPoint: null };
}

// A menu link and the planner must agree on the drink and its serving.
export function comparisonCatalogueServing(row: ComparisonMenuItem): string | null {
  const serving = evidenceServing(row);
  if (row.category === "beer" && serving !== null && comparisonServingKey(row, serving) === "pint"
    && !beerPintServing(row.category, serving, row.drinkLabel)) return null;
  if (!namesComparisonDrink(row) || !text(row.drinkLabel, DRINK_LABEL_MAX) || !text(serving, SERVING_MAX)
    || !comparisonServingIsExplicit(row, serving)) return null;
  return serving;
}

export function comparisonCatalogueDrinks(venues: readonly PubComparisonVenueInput[]): PubComparisonDrink[] {
  const drinks = new Map<string, PubComparisonDrink>();
  for (const venue of venues) for (const row of venue.evidence) {
    const serving = comparisonCatalogueServing(row);
    if (!serving) continue;
    const drink = { category: row.category, drinkLabel: row.drinkLabel, serving };
    const key = comparisonDrinkKey(drink);
    if (!drinks.has(key)) drinks.set(key, { ...drink, key });
  }
  return [...drinks.values()].sort((a, b) => a.category.localeCompare(b.category) || a.drinkLabel.localeCompare(b.drinkLabel) || a.serving.localeCompare(b.serving));
}

/** Fewer pubs than this is not a comparison, so the screen shows none. */
const NEARBY_PRICES_MIN_PUBS = 3;
export type NearbyDrinkPrice = { field: string; pubs: number; middlePence: number };

function middle(sorted: readonly number[]): number {
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : Math.round((sorted[half - 1]! + sorted[half]!) / 2);
}

/**
 * For each of a pub's own drinks ("Guinness, pint"): how many of the other pubs list the same
 * drink in the same serving, and the middle of their prices. Only eligible listed evidence counts,
 * so an estimate is never in it. A drink is read as one category, the one most pubs list it under.
 */
export function nearbyDrinkPrices(fields: readonly string[], venues: readonly PubComparisonVenueInput[]): NearbyDrinkPrice[] {
  const listed = venues.map((venue) => new Set(venue.evidence.map((row) => `${row.category}\n${comparisonLabelKey(row.category, row.drinkLabel)}`)));
  return fields.flatMap((field) => {
    const cut = field.lastIndexOf(",");
    const drinkLabel = field.slice(0, Math.max(cut, 0)).trim();
    const serving = field.slice(cut + 1).trim();
    if (!drinkLabel || !serving) return [];
    let best: number[] = [];
    for (const category of DRINK_CATEGORIES) {
      const label = `${category}\n${comparisonLabelKey(category, drinkLabel)}`;
      const prices = venues.flatMap((venue, index) => {
        if (!listed[index]!.has(label)) return [];
        const { lineTotalPence } = compareItem({ category, drinkLabel, serving, quantity: 1 }, venue);
        return lineTotalPence === null ? [] : [lineTotalPence];
      });
      if (prices.length > best.length) best = prices;
    }
    if (best.length < NEARBY_PRICES_MIN_PUBS) return [];
    return [{ field, pubs: best.length, middlePence: middle(best.sort((a, b) => a - b)) }];
  });
}
