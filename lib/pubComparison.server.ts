import "server-only";

import {
  COMPARISON_NEARBY_KM, comparisonMapHref, comparisonPubs, isComparisonPub, loadComparisonAddresses, nearbyComparisonPubs, type ComparisonLookup,
} from "@/lib/comparisonPubs.server";
import { usesLondonPriceIndex } from "@/lib/cityVenueIds";
import { measureNamedInDrinkText } from "@/lib/drinkMeasure";
import { isDrinkCategory, legacyPintPriceObservedAt, namedLegacyPintPriceSource } from "@/lib/drinks";
import { currencyForVenueId } from "@/lib/formatGbp";
import { iePriceBundleReader } from "@/lib/iePriceBundle.server";
import { landmarks } from "@/lib/landmarks";
import { isLivePintPriceRow, isLivePriceRow } from "@/lib/priceRowEligibility.mjs";
import {
  comparisonCatalogueDrinks, comparisonDrinkKey, comparisonEvidenceEligible, comparisonLabelKey, comparePubOrders, nearbyDrinkPrices,
  type NearbyDrinkPrice, type NearbyPubComparisonRequest, type NearbyPubComparisonResult, type PubComparisonCatalogue, type PubComparisonEvidence, type PubComparisonRequest,
  type PubComparisonResponse, type PubComparisonSeed, type PubComparisonSeedResult, type PubComparisonVenueInput, type PubComparisonWalk,
} from "@/lib/pubComparison";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { getPricedVenues } from "@/lib/venuePriceIndex";
import { hasPintPriceSemantics } from "@/lib/venues";
import { legCacheKey, polylineDistanceKm, type LngLat } from "@/lib/walkRoute";
import { doorStepsKm } from "@/lib/walkRouteDraw";
import { reserveOrsBudget } from "@/lib/walkRouteBudget";
import { fetchWalkLeg, orsApiKey } from "@/lib/walkRouteProvider";
import { walkRouteStore } from "@/lib/walkRouteStore";
import { walkMinutesFromKm } from "@/lib/walkMinutes";

export class PubComparisonReadError extends Error {
  constructor(public readonly status: 400 | 404 | 503, message: string) { super(message); }
}

type LocatedVenue = PubComparisonVenueInput & { point: LngLat };

function sourceUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function sourceDate(value: string | null | undefined): string | null {
  return value && Number.isFinite(Date.parse(value)) ? value : null;
}

function distinctPubs(lookups: readonly ComparisonLookup[]) {
  const canonicalIds = new Set<string>();
  const currency = lookups.length ? currencyForVenueId(lookups[0]!.canonicalId) : null;
  return lookups.map((lookup) => {
    if (lookup.status === "unavailable") throw new PubComparisonReadError(503, "We couldn't load the pubs. Try again.");
    if (!isComparisonPub(lookup)) {
      throw new PubComparisonReadError(404, "A selected pub is not available for comparison.");
    }
    if (currencyForVenueId(lookup.canonicalId) !== currency) {
      throw new PubComparisonReadError(400, "Choose pubs that use the same currency.");
    }
    if (canonicalIds.has(lookup.canonicalId)) throw new PubComparisonReadError(400, "Select different pubs for comparison.");
    canonicalIds.add(lookup.canonicalId);
    return lookup;
  });
}

export async function loadThirdPub(ids: readonly string[]) {
  const [a, b] = distinctPubs(await comparisonPubs(ids));
  if (!a || !b || ids.length !== 2) throw new PubComparisonReadError(400, "Select two different pubs.");
  const nearby = await Promise.all([a, b].map(({ venue }) => nearbyComparisonPubs({
    id: venue.id, point: [venue.lng, venue.lat],
  }, new Set([...ids, a.canonicalId, b.canonicalId]))));
  const [first, second] = nearby;
  if (!first || !second) throw new PubComparisonReadError(503, "We couldn't load nearby pubs. Try again.");
  const fromSecond = new Map(second.map(({ lookup, distance }) => [lookup.canonicalId, distance]));
  const [closest] = first.flatMap(({ lookup, distance }) => {
    const other = fromSecond.get(lookup.canonicalId);
    if (other === undefined) return [];
    return [{ lookup, distances: [distance, other] }];
  }).sort((left, right) => Math.max(...left.distances) - Math.max(...right.distances) || left.lookup.canonicalId.localeCompare(right.lookup.canonicalId));
  if (!closest) return { pub: null };
  const { lookup, distances } = closest;
  const { venue } = lookup;
  const address = lookup.address || (await loadComparisonAddresses()).get(venue.id) || null;
  return { pub: {
    id: venue.id, name: venue.name, address, borough: venue.borough, mapHref: comparisonMapHref(venue), distances,
  } };
}

async function comparisonPrices(venueId: string) {
  if (currencyForVenueId(venueId) === "EUR") return iePriceBundleReader();
  const { status, byVenue } = await ukPriceBundleRowsByVenue();
  return { status, rowsFor: (id: string) => byVenue.get(id) ?? [] };
}

export async function comparisonMenus(ids: string[]) {
  const pubs = (await comparisonPubs(ids)).filter(isComparisonPub);
  const unique = [...new Map(pubs.map(pub => [pub.canonicalId, pub])).values()];
  return readComparisonVenues(unique.map(pub => pub.canonicalId), unique);
}

async function readComparisonVenues(ids: readonly string[], suppliedLookups?: readonly ComparisonLookup[]): Promise<LocatedVenue[]> {
  if (!ids.length) return [];
  const lookups = distinctPubs(suppliedLookups ?? await comparisonPubs(ids));
  const needsLondonPrices = lookups.some((row) => usesLondonPriceIndex(row.canonicalId));
  const [priced, bundle, branches] = await Promise.all([
    needsLondonPrices ? getPricedVenues() : [],
    comparisonPrices(lookups[0]!.canonicalId),
    loadComparisonAddresses(),
  ]);
  if (needsLondonPrices && !priced.length) throw new Error("The London price index is empty.");
  const pricedById = new Map(priced.map((venue) => [venue.id, venue]));
  return lookups.map((lookup) => {
    const venue = pricedById.get(lookup.canonicalId);
    const evidence: PubComparisonEvidence[] = [];
    if (venue && hasPintPriceSemantics(venue)) for (const price of venue.prices) {
      if (!isLivePriceRow(price) || typeof price.price_gbp !== "number" || !price.pint_name?.trim()
        || measureNamedInDrinkText(price.pint_name) !== null
        || /\b(?:bottles?|bottled|cans?)\b|\d\s*(?:ml|cl|litres?)\b/i.test(price.pint_name)) continue;
      const serving = price.measure === "half" ? "half" : isLivePintPriceRow(price) ? "pint" : null;
      if (!serving) continue;
      const publisher = namedLegacyPintPriceSource(price);
      evidence.push({ category: "beer", drinkLabel: price.pint_name.trim(), serving,
        pricePence: Math.round(price.price_gbp * 100), sourceClass: "listed", sourceKind: "directory",
        sourceUrl: sourceUrl(publisher?.url), publisher: publisher?.label ?? null,
        date: sourceDate(legacyPintPriceObservedAt(price)), dateMeaning: "source-read", eligible: false });
    }
    for (const row of authoritativeBundleRows(bundle.rowsFor(lookup.canonicalId))) {
      if (!isDrinkCategory(row.category) || !row.drinkLabel?.trim() || row.lane === "estimate") continue;
      evidence.push({ category: row.category, drinkLabel: row.drinkLabel.trim(), serving: row.servingSize?.trim() || null,
        pricePence: Math.round(row.priceGbp * 100), sourceClass: "listed", sourceKind: row.lane,
        sourceUrl: sourceUrl(row.sourceUrl), publisher: row.publisher,
        date: sourceDate(row.observedAt), dateMeaning: "source-read", eligible: false });
    }
    for (const row of evidence) row.eligible = comparisonEvidenceEligible(row);
    return { id: lookup.canonicalId, name: lookup.venue.name, address: venue?.address || lookup.address || branches.get(lookup.canonicalId) || null,
      borough: lookup.venue.borough, evidence, readUnavailable: bundle.status === "unavailable",
      point: [lookup.venue.lng, lookup.venue.lat], mapHref: comparisonMapHref(lookup.venue) };
  });
}

export async function loadNearbyPubComparisons(input: NearbyPubComparisonRequest): Promise<NearbyPubComparisonResult> {
  const selected = await readComparisonVenues(input.request.venueIds);
  const origin = selected[0]!;
  const excludedLookups = await comparisonPubs(input.excludedVenueIds);
  if (selected.some((venue) => venue.readUnavailable) || excludedLookups.some((lookup) => lookup.status === "unavailable")) {
    throw new PubComparisonReadError(503, "We couldn't load nearby prices. Try again.");
  }
  const excluded = new Set([...input.request.venueIds, ...selected.map((venue) => venue.id),
    ...input.excludedVenueIds, ...excludedLookups.map((lookup) => lookup.canonicalId)]);
  const nearby = await nearbyComparisonPubs(origin, excluded);
  if (!nearby) throw new PubComparisonReadError(503, "We couldn't load nearby pubs. Try again.");
  const venues = await readComparisonVenues(nearby.map(({ lookup }) => lookup.canonicalId), nearby.map(({ lookup }) => lookup));
  if (venues.some((venue) => venue.readUnavailable)) throw new PubComparisonReadError(503, "We couldn't load nearby prices. Try again.");
  const original = comparePubOrders({ venueIds: [origin.id], order: input.request.order }, [origin]).venues[0]!;
  const candidates = venues.flatMap((venue, index) => {
    const result = comparePubOrders({ venueIds: [venue.id], order: input.request.order }, [venue]).venues[0]!;
    if (result.totalPence === null || (input.budgetPence !== undefined && result.totalPence > input.budgetPence)) return [];
    return [{ ...result, distanceKm: nearby[index]!.distance }];
  }).sort((a, b) => {
    const distance = a.distanceKm - b.distanceKm;
    const price = a.totalPence! - b.totalPence!;
    return (input.sort === "distance" ? distance || price : price || distance) || a.id.localeCompare(b.id);
  });
  return { origin: original, venues: candidates.slice(0, 10) };
}

/**
 * What the pubs near one pub list for its own drinks, like with like. It reads the same public
 * listed prices the comparison page reads: no estimate, and nothing a pub keeps private.
 */
export async function loadNearbyDrinkPrices(venueId: string, fields: readonly string[]): Promise<{ withinKm: number; nearby: NearbyDrinkPrice[] }> {
  const [origin] = distinctPubs(await comparisonPubs([venueId]));
  const around = origin && await nearbyComparisonPubs({ id: origin.canonicalId, point: [origin.venue.lng, origin.venue.lat] }, new Set([venueId, origin.canonicalId]));
  if (!around) throw new PubComparisonReadError(503, "We couldn't load nearby pubs. Try again.");
  const venues = await readComparisonVenues(around.map(({ lookup }) => lookup.canonicalId), around.map(({ lookup }) => lookup));
  if (venues.some((venue) => venue.readUnavailable)) throw new PubComparisonReadError(503, "We couldn't load nearby prices. Try again.");
  return { withinKm: COMPARISON_NEARBY_KM, nearby: nearbyDrinkPrices(fields, venues) };
}

export async function loadPubComparisonCatalogue(ids: readonly string[]): Promise<PubComparisonCatalogue> {
  return catalogueFor(await readComparisonVenues(ids));
}

function catalogueFor(venues: readonly LocatedVenue[]): PubComparisonCatalogue {
  const point = venues[0]?.point;
  return { status: "ready",
    ...(point && point.every(Number.isFinite) ? { origin: { lat: point[1], lng: point[0] } } : {}),
    venues: venues.map(({ id, name, address, borough }) => ({ id, name, address, borough })),
    drinks: comparisonCatalogueDrinks(venues), meetingPoints: venues.every(({ id }) => usesLondonPriceIndex(id))
      ? landmarks.map(({ id, name }) => ({ id, name })) : [],
    coverage: venues.some((venue) => venue.readUnavailable) ? "partial" : "ready" };
}

export async function loadPubComparisonSeed(seed: PubComparisonSeed): Promise<PubComparisonSeedResult> {
  const origin = (await readComparisonVenues([seed.venueId]))[0]!;
  const label = comparisonLabelKey(seed.category, seed.drinkLabel);
  const choices = comparisonCatalogueDrinks([origin]).filter((drink) => drink.category === seed.category
    && comparisonLabelKey(drink.category, drink.drinkLabel) === label);
  const chosen = seed.serving
    ? choices.find((drink) => comparisonDrinkKey(drink) === comparisonDrinkKey({ ...seed, serving: seed.serving! }))
    : choices.length === 1 ? choices[0] : undefined;
  const order = chosen ? [{ category: chosen.category, drinkLabel: chosen.drinkLabel, serving: chosen.serving, quantity: 1 }] : [];
  const selected = [origin];
  if (chosen && Number.isFinite(origin.point[0]) && Number.isFinite(origin.point[1])) {
    const nearby = await nearbyComparisonPubs(origin, new Set([origin.id]));
    if (!nearby) throw new PubComparisonReadError(503, "We couldn't load nearby pubs. Try again.");
    nearby.sort((a, b) => a.distance - b.distance || a.lookup.canonicalId.localeCompare(b.lookup.canonicalId));
    const venues = await readComparisonVenues(nearby.map(({ lookup }) => lookup.canonicalId), nearby.map(({ lookup }) => lookup));
    for (const venue of venues) {
      if (selected.length === 3) break;
      const result = comparePubOrders({ venueIds: [venue.id], order }, [venue]);
      if (result.venues[0]?.items[0]?.status === "matched") selected.push(venue);
    }
  }
  const request = { venueIds: selected.map((venue) => venue.id), order };
  const prices = chosen ? Object.fromEntries(comparePubOrders(request, selected).venues.map((pub) => [pub.id, pub.totalPence])) : undefined;
  return { ...catalogueFor(selected), request, prices };
}

const WALK_UNAVAILABLE: PubComparisonWalk = { status: "unavailable", minutes: null, method: null, timing: null };

async function comparisonWalk(from: LngLat, to: LngLat, signal?: AbortSignal): Promise<PubComparisonWalk> {
  if (signal?.aborted) return WALK_UNAVAILABLE;
  try {
    const store = walkRouteStore();
    const key = legCacheKey(from, to);
    let coordinates = await store.getLeg(key);
    if (!coordinates) {
      const apiKey = orsApiKey();
      if (!apiKey || signal?.aborted) return WALK_UNAVAILABLE;
      const reservation = await reserveOrsBudget(Date.now(), signal);
      if (!reservation) return WALK_UNAVAILABLE;
      try {
        if (!reservation.commit()) return WALK_UNAVAILABLE;
        coordinates = await fetchWalkLeg(from, to, { apiKey, signal });
        if (coordinates) await store.putLeg(key, coordinates);
      } finally { await reservation.release(); }
    }
    if (!coordinates || signal?.aborted) return WALK_UNAVAILABLE;
    return { status: "routed", minutes: walkMinutesFromKm(polylineDistanceKm(coordinates) + doorStepsKm(coordinates, from, to)), method: "ors", timing: "shared-walking-pace" };
  } catch { return WALK_UNAVAILABLE; }
}

export async function loadPubComparison(request: PubComparisonRequest, signal?: AbortSignal): Promise<PubComparisonResponse> {
  const meetingPoint = request.meetingPointId ? landmarks.find((point) => point.id === request.meetingPointId) : null;
  if (request.meetingPointId && !meetingPoint) throw new PubComparisonReadError(400, "Select a listed public meeting point.");
  const venues = await readComparisonVenues(request.venueIds);
  if (meetingPoint && !venues.every(({ id }) => usesLondonPriceIndex(id))) {
    throw new PubComparisonReadError(400, "This meeting point is only available for London pubs.");
  }
  const result = comparePubOrders({ ...request, venueIds: venues.map((venue) => venue.id) }, venues);
  if (meetingPoint) {
    const walks = await Promise.all(venues.map((venue) => comparisonWalk(meetingPoint.coordinates, venue.point, signal)));
    result.meetingPoint = { id: meetingPoint.id, name: meetingPoint.name };
    result.venues.forEach((venue, index) => { venue.walk = walks[index] ?? WALK_UNAVAILABLE; });
  }
  return result;
}
