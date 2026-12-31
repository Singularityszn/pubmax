import "server-only";

// The prices a pub sent and a moderator approved, as rows for its menu and its page.
// lib/savePubPint.server.ts puts the pint on the map.

import { beerPintServing, listedBeerPintRow, newestVenuePints } from "@/lib/beerPintServing";
import { BUSINESS_SERVINGS, correctionPrice, drinkField } from "@/lib/businessPrices";
import { COMMUNITY_PRICE_MAX_GBP, COMMUNITY_PRICE_MIN_GBP } from "@/lib/communityPrice";
import { drinkCategoryFromText } from "@/lib/drinkCategoryFromText";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { sharesRatingAcrossServings } from "@/lib/drinkMenuIdentity";
import { drinkSelectionKey, reviewedDrinkItemId, type DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import { isDrinkCategory, type DrinkCategory } from "@/lib/drinks";
import { operatorColumnsForDisplay } from "@/lib/menuPriceColumns";
import { columnPriceLabel } from "@/lib/menuServingLabel";
import type { ListedPriceInput } from "@/lib/priceTier";
import type { OperatorProposal } from "@/lib/operatorProposals";
import { operatorProposalsStore } from "@/lib/operatorProposalsStore";
import { pintDisplayName } from "@/lib/pubPintRows";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { storedVenueIds } from "@/lib/venueAliases";
import { venueListedPint } from "@/lib/venueListedPint";
import { venueMenuForInspector, venueMenuLookupKeys } from "@/lib/venueMenu";
import type { Venue } from "@/lib/venues";

export type SentPrice = { field: string; priceGbp: number; approvedAt: string };
type Drink = { name: string; category: DrinkCategory; servingSize?: string };
type SentDrink = SentPrice & Drink;

/** The approved prices in a pub's corrections, newest first, one for each drink. */
export function approvedPrices(corrections: readonly OperatorProposal[]): SentPrice[] {
  const newest = new Map<string, SentPrice>();
  for (const { venueId, payload, status, reviewedAt, createdAt } of corrections) {
    const priceGbp = status === "accepted" ? correctionPrice(payload, venueId) : null;
    const key = payload.field?.toLowerCase() ?? "";
    if (priceGbp === null || newest.has(key)) continue;
    newest.set(key, { field: payload.field!, priceGbp, approvedAt: reviewedAt ?? createdAt });
  }
  return [...newest.values()];
}

/** THROWS when they cannot be read. */
export async function approvedPubPrices(venueId: string): Promise<SentPrice[]> {
  return approvedPrices(await operatorProposalsStore().listCorrectionsForVenue(venueId));
}

const HELD_MS = 60_000;
type Held = { at: number; byVenue: Promise<Map<string, OperatorProposal[]>> };
// On the process, because a build gives each route its own copy of this module.
const shared = globalThis as typeof globalThis & { __pubmaxHeldPubPrices?: Held | null };

async function acceptedByVenue(): Promise<Map<string, OperatorProposal[]>> {
  return Map.groupBy(await operatorProposalsStore().listAcceptedCorrections(), ({ venueId }) => venueId);
}

/** The same prices from one copy of every pub's, up to a minute old, so a page that many people open does not wait. */
export async function heldPubPrices(venueId: string): Promise<SentPrice[]> {
  let held = shared.__pubmaxHeldPubPrices;
  if (!held || Date.now() - held.at >= HELD_MS) {
    const mine = held = { at: Date.now(), byVenue: acceptedByVenue() };
    shared.__pubmaxHeldPubPrices = mine;
    mine.byVenue.catch(() => { if (shared.__pubmaxHeldPubPrices === mine) dropHeldPubPrices(); });
  }
  const [byVenue, ids] = await Promise.all([held.byVenue, storedVenueIds(venueId)]);
  return approvedPrices(ids.flatMap((id) => byVenue.get(id) ?? []));
}

export function dropHeldPubPrices(): void {
  shared.__pubmaxHeldPubPrices = null;
}

/** A drink the pub added itself has only the words it typed: "Guinness, pint". */
function typedDrink(field: string): Drink {
  const serving = BUSINESS_SERVINGS.find((size) => field.toLowerCase().endsWith(`, ${size.toLowerCase()}`));
  const cut = serving ? -1 : field.lastIndexOf(", ");
  if (cut > 0) {
    // A drink we listed and no longer hold. Its serving is not one a pub can type, so it stays as written and makes no pint.
    const name = field.slice(0, cut);
    return { name, category: drinkCategoryFromText(name) ?? "other", servingSize: field.slice(cut + 2) };
  }
  const name = serving ? field.slice(0, -(serving.length + 2)) : field;
  const pour = serving === "Pint" || serving === "Half";
  const category = pour && beerPintServing("beer", "pint", name) ? "beer" : drinkCategoryFromText(name) ?? (pour ? "beer" : "other");
  return { name, category, ...(serving ? { servingSize: serving.toLowerCase() } : {}) };
}

/** The serving Business shows for a listed row. One of two amounts on a menu line has its position for a serving. */
const rowServing = (row: UkPriceBundleRow) => row.priceColumn === undefined ? row.servingSize : columnPriceLabel(row.priceColumn);
const rowField = (row: UkPriceBundleRow) => drinkField(pintDisplayName(row.drinkLabel ?? ""), rowServing(row)).toLowerCase();

/** The listed row for each field Business shows. A correction keeps that row's drink, category and serving. */
function listedRows(rows: readonly UkPriceBundleRow[]): Map<string, UkPriceBundleRow & { category: DrinkCategory; drinkLabel: string }> {
  const listed = new Map<string, UkPriceBundleRow & { category: DrinkCategory; drinkLabel: string }>();
  for (const row of rows) {
    const { category, drinkLabel } = row;
    // A numbered amount shows only with its menu flag, so no field names one without it.
    if (row.priceColumn !== undefined && !row.menuOnly) continue;
    if (drinkLabel && isDrinkCategory(category) && !listed.has(rowField(row))) listed.set(rowField(row), { ...row, category, drinkLabel });
  }
  return listed;
}

function sentDrinks(
  sent: readonly SentPrice[], venue: Venue | null, updates: DrinkPriceUpdate[], rows: readonly UkPriceBundleRow[] = [],
): SentDrink[] {
  if (sent.length === 0) return [];
  const menu = new Map<string, Drink>();
  for (const { name, category, servingSize } of venue ? venueMenuForInspector(venue, updates) : []) {
    const field = drinkField(pintDisplayName(name), servingSize).toLowerCase();
    if (!menu.has(field)) menu.set(field, { name, category, servingSize });
  }
  for (const [field, row] of listedRows(rows)) {
    const servingSize = rowServing(row);
    if (!menu.has(field)) menu.set(field, { name: row.drinkLabel, category: row.category, ...(servingSize ? { servingSize } : {}) });
  }
  return sent.map((price) => ({ ...price, ...(menu.get(price.field.toLowerCase()) ?? typedDrink(price.field)) }));
}

const pintKey = (name: string | null | undefined) => pintDisplayName((name ?? "").trim()).toLowerCase();

/** `listed` is our own record of the pint. A pint the pub priced has none. */
type Pint = { name: string; priceGbp: number; listed?: ListedPriceInput };

/** The pint our own records give the pub, by the map's rule, without the drinks in `repriced`. */
function listedPint(venue: Venue | null, rows: readonly UkPriceBundleRow[], repriced: ReadonlySet<string>): Pint | null {
  const { listed } = runtimeBundlePricesForCategory(rows.filter((row) => !repriced.has(pintKey(row.drinkLabel))), "beer");
  if (listed) return { name: listed.drinkLabel ?? "", priceGbp: listed.priceGbp, listed };
  const pints = venue ? newestVenuePints(venue.prices, venue.kind, Date.now()) : [];
  const cheapest = pints.flatMap(({ pint_name, price_gbp }) =>
    (typeof price_gbp === "number" && !repriced.has(pintKey(pint_name)) ? { name: pint_name, priceGbp: price_gbp } : []))
    .sort((a, b) => a.priceGbp - b.priceGbp)[0];
  if (!venue || !cheapest) return null;
  const { name, priceGbp } = cheapest;
  const held = venueListedPint({ cheapestPrice: priceGbp, cheapestPint: name, prices: venue.prices });
  return { name, priceGbp, listed: {
    priceGbp, drinkLabel: name, servingSize: "pint",
    sourceUrl: held?.publisher?.url ?? pubPageUrl(venue.id), publisher: held?.publisher?.label ?? null,
    // No recorded read is an empty day, never the day of another drink's correction.
    observedAt: held?.observedOn ?? "",
  } };
}

/**
 * The pub's cheapest pint once its own prices replace ours. Null when they change neither its drink nor its price.
 * `samePrice` marks a new drink at the price we already showed.
 * `at` is when the pint changed, which orders the map's saves. It is not the day a pint in `listed` was read.
 */
export function pubPint(
  sent: readonly SentPrice[], venue: Venue | null, rows: readonly UkPriceBundleRow[], updates: DrinkPriceUpdate[] = [],
): (Pint & { at: number; samePrice?: true }) | null {
  const pints = sentDrinks(sent, venue, updates, rows)
    .filter((drink) => drink.priceGbp >= COMMUNITY_PRICE_MIN_GBP && drink.priceGbp <= COMMUNITY_PRICE_MAX_GBP
      && listedBeerPintRow({ category: drink.category, servingSize: drink.servingSize, drinkLabel: drink.name }))
    .map(({ name, priceGbp, approvedAt }) => ({ name, priceGbp, at: Date.parse(approvedAt) }))
    .sort((a, b) => a.priceGbp - b.priceGbp || b.at - a.at);
  const cheapest = pints[0];
  if (!cheapest) return null;
  const rest = listedPint(venue, rows, new Set(pints.map(({ name }) => pintKey(name))));
  if (!rest || cheapest.priceGbp <= rest.priceGbp) return cheapest;
  // The pub raised the pint we showed, so another drink we list is now its cheapest.
  const shown = listedPint(venue, rows, new Set());
  const samePrice = rest.priceGbp === shown?.priceGbp;
  if (samePrice && pintKey(rest.name) === pintKey(shown?.name)) return null;
  return { ...rest, at: Math.max(...pints.map(({ at }) => at)), ...(samePrice ? { samePrice } : {}) };
}

export const pubPageUrl = (venueId: string) => `${PRODUCTION_SITE_ORIGIN}/pubs/${encodeURIComponent(venueId)}`;

/** The menu updates with the approved prices in place of ours, whatever the date of ours. */
export function withPubSentDrinks(venue: Venue, sent: readonly SentPrice[], updates: DrinkPriceUpdate[]): DrinkPriceUpdate[] {
  const venueKey = venueMenuLookupKeys(venue)[0];
  if (!venueKey || sent.length === 0) return updates;
  const own = sentDrinks(sent, venue, updates).map(({ name, category, servingSize, priceGbp, approvedAt }) => {
    const update: DrinkPriceUpdate = {
      venueKey, drinkName: name, category, priceGbp, observedAt: approvedAt, lane: "publisher",
      source: { label: venue.name, url: pubPageUrl(venue.id), licence: "Price sent by the pub" },
      ...(servingSize ? { servingSize } : {}),
    };
    return servingSize && !sharesRatingAcrossServings(category) ? { ...update, itemId: reviewedDrinkItemId(update) } : update;
  });
  const drinkKey = (update: DrinkPriceUpdate) => drinkSelectionKey(venueKey, update.drinkName, update.category, update.servingSize);
  const repriced = new Set(own.map(drinkKey));
  return [...updates.filter((update) => !repriced.has(drinkKey(update))), ...own];
}

/** The listed rows of a pub's page with its approved prices in place of ours, whatever the date of ours. */
export function withPubSentRows(
  venue: { id: string; name: string }, rows: readonly UkPriceBundleRow[], sent: readonly SentPrice[],
): UkPriceBundleRow[] {
  // A pub operator cannot reprice a club menu or turn it into a comparable pint.
  if (reviewedBaseClub(venue.id)) return rows.filter((row) => row.venueId === venue.id && row.menuOnly);
  const own = new Map(sent.map((price) => [price.field.toLowerCase(), price]));
  // Earlier captures flag a pair of amounts only as a pair. Flag them first, so the amount left keeps its place.
  const shown = own.size ? operatorColumnsForDisplay(rows) : rows;
  const kept = shown.filter((row) => !own.has(rowField(row)));
  const listed = listedRows(shown);
  return [...[...own.entries()].map(([key, { field, priceGbp, approvedAt }]): UkPriceBundleRow => {
    const row = listed.get(key);
    const { name, category, servingSize } = row ? { name: row.drinkLabel, category: row.category, servingSize: row.servingSize } : typedDrink(field);
    return {
      venueId: venue.id, name: venue.name, category, priceGbp, lane: "site-harvest", standing: "listed",
      sourceUrl: pubPageUrl(venue.id), publisher: venue.name, observedAt: approvedAt, basis: null, sampleSize: null,
      drinkLabel: name, ...(servingSize ? { servingSize } : {}),
      ...(row?.priceColumn !== undefined ? { priceColumn: row.priceColumn, menuOnly: row.menuOnly } : {}),
    };
  }), ...kept];
}
