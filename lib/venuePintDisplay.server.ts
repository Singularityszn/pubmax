import "server-only";

import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { canReplaceEstimate, mapPintOf } from "@/lib/communityPrice";
import { readCommunityPriceCategoryIndex } from "@/lib/communityPriceStore";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { pintTrustFor, pintTrustSignalFields } from "@/lib/pintTrust";
import { priceStandingFor } from "@/lib/priceTier";
import { mergePriceUpdates, parsePriceUpdates } from "@/lib/priceUpdates";
import { publicPricedDropsByVenue } from "@/lib/publicPintDropPrices.server";
import { slimVenueToPin } from "@/lib/slimPins";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { venueBundlePrices, venuePriceLane, venuePriceLaneObservedGbp, venueSourcedPrice } from "@/lib/venuePriceLane";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import type { SlimVenue } from "@/lib/venuesSlim";
import priceUpdates from "@/public/data/price_updates/latest.json";

export type VenuePintDisplay = { priceGbp: number; estimated: boolean };

function isLondonVenue(id: string): boolean {
  return !cityIdFromVenueId(id) && !isNationalBaseVenueId(id);
}

export async function readVenuePintDisplays(venues: readonly SlimVenue[]): Promise<Map<string, VenuePintDisplay>> {
  const displays = new Map<string, VenuePintDisplay>();
  if (venues.length === 0) return displays;
  const now = Date.now();
  const ids = venues.map((venue) => venue.id);
  const [bundle, zoneIndex, drops, community] = await Promise.all([
    ukPriceBundleReader(),
    ids.some(isLondonVenue) ? loadZonePintIndex() : null,
    publicPricedDropsByVenue(ids).catch(() => null),
    readCommunityPriceCategoryIndex([BUNDLE_DEFAULT_CATEGORY], now).catch(() => null),
  ]);
  const beerByVenue = new Map(community?.prices.map((price) => [price.venueId, price]));
  const pins = venues.map((slim) => {
    const pin = slimVenueToPin(slim);
    return {
      ...pin,
      cheapestPrice: comparablePint(slim),
      bundlePrices: bundle.status === "unavailable"
        ? null : runtimeBundlePricesForCategory(bundle.rowsFor(pin.id), BUNDLE_DEFAULT_CATEGORY),
    };
  });
  const priced = mergePriceUpdates(pins, parsePriceUpdates(priceUpdates, now), (pin) =>
    isLondonVenue(pin.id) ? pin.id : "",
  );
  for (const venue of priced) {
    const index = isLondonVenue(venue.id) ? zoneIndex : null;
    const venueDrops = drops?.get(venue.id) ?? [];
    const trust = pintTrustSignalFields(pintTrustFor(venueDrops, now));
    const beer = beerByVenue.get(venue.id);
    const mapBeer = beer ? mapPintOf(beer, () => canReplaceEstimate(venue, trust.latestContributorPrice, index)) : null;
    const contributorPrice = mapBeer && (trust.latestContributorAt ?? 0) <= mapBeer.submittedAt
      ? mapBeer.priceGbp : trust.latestContributorPrice;
    const lane = venuePriceLane(venue, contributorPrice, venueSourcedPrice(venue), venueBundlePrices(venue, index));
    if (!lane) continue;
    const estimated = lane.lane === "estimate";
    if (estimated && (!drops || !community || community.degraded || venueDrops.length > 0 || beer)) continue;
    const priceGbp = estimated
      ? priceStandingFor({ estimate: lane.estimate }).priceGbp
      : venuePriceLaneObservedGbp(lane);
    if (priceGbp !== null && Number.isFinite(priceGbp) && priceGbp > 0) {
      displays.set(venue.id, { priceGbp, estimated });
    }
  }
  return displays;
}
