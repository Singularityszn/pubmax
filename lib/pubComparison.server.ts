import "server-only";

import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { getCity } from "@/lib/cities";
import { measureNamedInDrinkText } from "@/lib/drinkMeasure";
import { isDrinkCategory, legacyPintPriceObservedAt, namedLegacyPintPriceSource } from "@/lib/drinks";
import { landmarks } from "@/lib/landmarks";
import { haversineKm } from "@/lib/haversine";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { isLivePintPriceRow, isLivePriceRow } from "@/lib/priceRowEligibility.mjs";
import {
  comparisonCatalogueDrinks, comparisonDrinkKey, comparisonEvidenceEligible, comparePubOrders,
  type NearbyPubComparisonRequest, type NearbyPubComparisonResult, type PubComparisonCatalogue, type PubComparisonEvidence, type PubComparisonRequest,
  type PubComparisonResponse, type PubComparisonSeed, type PubComparisonSeedResult, type PubComparisonVenueInput, type PubComparisonWalk,
} from "@/lib/pubComparison";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { lookupCanonicalVenue, readCityVenueIndex, type CanonicalVenueLookup } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { hasPintPriceSemantics } from "@/lib/venues";
import { legCacheKey, polylineDistanceKm, type LngLat } from "@/lib/walkRoute";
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

async function readComparisonVenues(ids: readonly string[], suppliedLookups?: readonly CanonicalVenueLookup[]): Promise<LocatedVenue[]> {
  if (!ids.length) return [];
  const [lookups, priced, bundle] = await Promise.all([
    suppliedLookups ?? Promise.all(ids.map(lookupCanonicalVenue)),
    loadPintPriceLandingVenuesOrThrow(),
    ukPriceBundleRowsByVenue(),
  ]);
  const canonicalIds = new Set<string>();
  const pricedById = new Map(priced.map((venue) => [venue.id, venue]));
  return lookups.map((lookup) => {
    if (lookup.status === "unavailable") throw new PubComparisonReadError(503, "Pub records could not be read.");
    if (lookup.status === "unknown" || lookup.venue.retired || !isPublicRankablePub(lookup.venue)) {
      throw new PubComparisonReadError(404, "A selected pub is not available for comparison.");
    }
    if (cityIdFromVenueId(lookup.canonicalId) !== null || isNationalBaseVenueId(lookup.canonicalId)) {
      throw new PubComparisonReadError(400, "Select London pubs for this comparison.");
    }
    if (canonicalIds.has(lookup.canonicalId)) throw new PubComparisonReadError(400, "Select different pubs for comparison.");
    canonicalIds.add(lookup.canonicalId);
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
    for (const row of authoritativeBundleRows(bundle.byVenue.get(lookup.canonicalId) ?? [])) {
      if (!isDrinkCategory(row.category) || !row.drinkLabel?.trim() || row.lane === "estimate") continue;
      evidence.push({ category: row.category, drinkLabel: row.drinkLabel.trim(), serving: row.servingSize?.trim() || null,
        pricePence: Math.round(row.priceGbp * 100), sourceClass: "listed", sourceKind: row.lane,
        sourceUrl: sourceUrl(row.sourceUrl), publisher: row.publisher,
        date: sourceDate(row.observedAt), dateMeaning: "source-read", eligible: false });
    }
    for (const row of evidence) row.eligible = comparisonEvidenceEligible(row);
    return { id: lookup.canonicalId, name: lookup.venue.name, address: venue?.address || null,
      borough: lookup.venue.borough, evidence, readUnavailable: bundle.status === "unavailable",
      point: [lookup.venue.lng, lookup.venue.lat], mapHref: venueMapUrl(lookup.canonicalId) };
  });
}

export async function loadNearbyPubComparisons(input: NearbyPubComparisonRequest): Promise<NearbyPubComparisonResult> {
  const selected = await readComparisonVenues(input.request.venueIds);
  const origin = selected[0]!;
  const [index, excludedLookups] = await Promise.all([
    readCityVenueIndex(getCity("london")), Promise.all(input.excludedVenueIds.map(lookupCanonicalVenue)),
  ]);
  if (!index || !Number.isFinite(origin.point[0]) || !Number.isFinite(origin.point[1])) {
    throw new PubComparisonReadError(503, "Nearby pubs could not be read.");
  }
  if (selected.some((venue) => venue.readUnavailable) || excludedLookups.some((lookup) => lookup.status === "unavailable")) {
    throw new PubComparisonReadError(503, "Nearby pub prices could not be read.");
  }
  const excluded = new Set([...input.request.venueIds, ...selected.map((venue) => venue.id),
    ...input.excludedVenueIds, ...excludedLookups.map((lookup) => lookup.canonicalId)]);
  const nearby = [...index.values()].flatMap(({ venue, slimVenue }) => {
    if (excluded.has(venue.id) || venue.retired || !isPublicRankablePub(venue)
      || !Number.isFinite(venue.lat) || !Number.isFinite(venue.lng)) return [];
    const distance = haversineKm(origin.point, [venue.lng, venue.lat]);
    return distance <= 2 ? [{ venue, slimVenue, distance }] : [];
  });
  const venues = await readComparisonVenues(nearby.map(({ venue }) => venue.id), nearby.map(({ venue, slimVenue }) => ({
    status: "found", canonicalId: venue.id, venue, slimVenue,
  })));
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

export async function loadPubComparisonCatalogue(ids: readonly string[]): Promise<PubComparisonCatalogue> {
  const venues = await readComparisonVenues(ids);
  return { status: "ready", venues: venues.map(({ id, name, address, borough }) => ({ id, name, address, borough })),
    drinks: comparisonCatalogueDrinks(venues), meetingPoints: landmarks.map(({ id, name }) => ({ id, name })),
    coverage: venues.some((venue) => venue.readUnavailable) ? "partial" : "ready" };
}

export async function loadPubComparisonSeed(seed: PubComparisonSeed): Promise<PubComparisonSeedResult> {
  const origin = (await readComparisonVenues([seed.venueId]))[0]!;
  const choices = comparisonCatalogueDrinks([origin]).filter((drink) => drink.category === seed.category
    && drink.drinkLabel.trim().toLocaleLowerCase("en-GB") === seed.drinkLabel.trim().toLocaleLowerCase("en-GB"));
  const chosen = seed.serving
    ? choices.find((drink) => comparisonDrinkKey(drink) === comparisonDrinkKey({ ...seed, serving: seed.serving! }))
    : choices.length === 1 ? choices[0] : undefined;
  const order = chosen ? [{ category: chosen.category, drinkLabel: chosen.drinkLabel, serving: chosen.serving, quantity: 1 }] : [];
  const selected = [origin];
  if (chosen && Number.isFinite(origin.point[0]) && Number.isFinite(origin.point[1])) {
    const [priced, bundle] = await Promise.all([loadPintPriceLandingVenuesOrThrow(), ukPriceBundleRowsByVenue()]);
    const sameName = (label: string | null | undefined) => label?.trim().toLocaleLowerCase("en-GB") === chosen.drinkLabel.trim().toLocaleLowerCase("en-GB");
    const ids = new Set(seed.category === "beer" ? priced.filter((venue) => venue.prices.some((price) => sameName(price.pint_name))).map((venue) => venue.id) : []);
    for (const [id, rows] of bundle.byVenue) if (rows.some((row) => row.category === chosen.category && sameName(row.drinkLabel))) ids.add(id);
    ids.delete(origin.id);
    const lookups = await Promise.all([...ids].map(lookupCanonicalVenue));
    const nearby = lookups.flatMap((lookup) => {
      if (lookup.status !== "found" || lookup.canonicalId === origin.id || lookup.venue.retired
        || cityIdFromVenueId(lookup.canonicalId) !== null || isNationalBaseVenueId(lookup.canonicalId)
        || !isPublicRankablePub(lookup.venue) || !Number.isFinite(lookup.venue.lat) || !Number.isFinite(lookup.venue.lng)) return [];
      const distance = haversineKm(origin.point, [lookup.venue.lng, lookup.venue.lat]);
      return distance <= 2 ? [{ id: lookup.canonicalId, distance }] : [];
    }).sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
    for (const candidate of nearby) {
      if (selected.length === 3) break;
      if (selected.some((venue) => venue.id === candidate.id)) continue;
      try {
        const venue = (await readComparisonVenues([candidate.id]))[0]!;
        const result = comparePubOrders({ venueIds: [venue.id], order }, [venue]);
        if (result.venues[0]?.items[0]?.status === "matched") selected.push(venue);
      } catch (error) {
        if (!(error instanceof PubComparisonReadError) || error.status === 503) throw error;
      }
    }
  }
  return { request: { venueIds: selected.map((venue) => venue.id), order },
    venues: selected.map(({ id, name, address, borough }) => ({ id, name, address, borough })) };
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
    return { status: "routed", minutes: walkMinutesFromKm(polylineDistanceKm(coordinates)), method: "ors", timing: "shared-walking-pace" };
  } catch { return WALK_UNAVAILABLE; }
}

export async function loadPubComparison(request: PubComparisonRequest, signal?: AbortSignal): Promise<PubComparisonResponse> {
  const meetingPoint = request.meetingPointId ? landmarks.find((point) => point.id === request.meetingPointId) : null;
  if (request.meetingPointId && !meetingPoint) throw new PubComparisonReadError(400, "Select a listed public meeting point.");
  const venues = await readComparisonVenues(request.venueIds);
  const result = comparePubOrders({ ...request, venueIds: venues.map((venue) => venue.id) }, venues);
  if (meetingPoint) {
    const walks = await Promise.all(venues.map((venue) => comparisonWalk(meetingPoint.coordinates, venue.point, signal)));
    result.meetingPoint = { id: meetingPoint.id, name: meetingPoint.name };
    result.venues.forEach((venue, index) => { venue.walk = walks[index] ?? WALK_UNAVAILABLE; });
  }
  return result;
}
