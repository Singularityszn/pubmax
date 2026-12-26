import "server-only";

import { basePubPrice } from "@/lib/basePubPrice";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { usesLondonPriceIndex } from "@/lib/cityVenueIds";
import { canReplaceEstimate, isCorroborated, mapPintOf } from "@/lib/communityPrice";
import { readCommunityPriceCategoryIndex } from "@/lib/communityPriceStore";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { pintTrustFor, pintTrustSignalFields } from "@/lib/pintTrust";
import { priceStandingFor } from "@/lib/priceTier";
import { heldPricedDropsByVenue, publicPricedDropsByVenue } from "@/lib/publicPintDropPrices.server";
import { slimVenueToPin } from "@/lib/slimPins";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { venueBundlePrices, venuePriceLane, venuePriceLaneObservedGbp } from "@/lib/venuePriceLane";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { SlimVenue } from "@/lib/venuesSlim";

export type VenuePintDisplay = {
  priceGbp: number;
  estimated: boolean;
  /** ISO time of the report, from a drinker or the pub. Present only when the price comes from one. */
  loggedAt?: string;
  /** Present only when a second person confirmed that log. */
  confirmed?: true;
  /** Present only when the pub sent the price itself. */
  fromPub?: true;
};

/**
 * `heldLogs` is for a page that many people view: it takes the logged prices from a copy up to a minute old, and
 * rejects when they cannot be read. Without it they are read now, and the listed prices still answer when that fails.
 * `onFailedRead` takes the place of the rejection: it reports logs or a price list that cannot be read, and the prices
 * that were read still answer.
 */
export type PintDisplayOptions = { heldLogs?: boolean; onFailedRead?: () => void };

export async function readVenuePintDisplays(
  venues: readonly SlimVenue[],
  { heldLogs = false, onFailedRead }: PintDisplayOptions = {},
): Promise<Map<string, VenuePintDisplay>> {
  const displays = new Map<string, VenuePintDisplay>();
  if (venues.length === 0) return displays;
  const now = Date.now();
  const ids = venues.map((venue) => venue.id);
  const [bundle, zoneIndex, drops, community] = await Promise.all([
    ukPriceBundleReader(),
    ids.some(usesLondonPriceIndex) ? loadZonePintIndex() : null,
    (heldLogs ? heldPricedDropsByVenue : publicPricedDropsByVenue)(ids).catch(() => null),
    readCommunityPriceCategoryIndex([BUNDLE_DEFAULT_CATEGORY], now).catch(() => null),
  ]);
  const logsFailed = !drops || !community || community.degraded;
  if (onFailedRead) {
    if (logsFailed || bundle.status === "unavailable") onFailedRead();
  } else if (heldLogs && logsFailed) throw new Error("Logged pint prices unavailable");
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
  for (const venue of pins) {
    const index = usesLondonPriceIndex(venue.id) ? zoneIndex : null;
    const venueDrops = drops?.get(venue.id) ?? [];
    const trust = pintTrustSignalFields(pintTrustFor(venueDrops, now));
    const beer = beerByVenue.get(venue.id);
    const mapBeer = beer ? mapPintOf(beer, () => canReplaceEstimate(venue, trust.latestContributorPrice, index)) : null;
    const logged = mapBeer && (trust.latestContributorAt ?? 0) <= mapBeer.submittedAt
      ? { priceGbp: mapBeer.priceGbp, at: mapBeer.submittedAt, confirmed: isCorroborated(mapBeer), fromPub: mapBeer.fromPub }
      : { priceGbp: trust.latestContributorPrice, at: trust.latestContributorAt, confirmed: true, fromPub: undefined };
    const lane = venuePriceLane(venue, logged.priceGbp, null, venueBundlePrices(venue, index));
    if (!lane) continue;
    const estimated = lane.lane === "estimate";
    if (estimated && logsFailed) continue;
    const priceGbp = estimated
      ? priceStandingFor({ estimate: lane.estimate }).priceGbp
      : venuePriceLaneObservedGbp(lane);
    if (priceGbp !== null && Number.isFinite(priceGbp) && priceGbp > 0) {
      displays.set(venue.id, {
        priceGbp,
        estimated,
        ...(lane.lane === "contributor" && logged.at !== null
          ? { loggedAt: new Date(logged.at).toISOString(), ...(logged.confirmed ? { confirmed: true as const } : {}), ...(logged.fromPub ? { fromPub: true as const } : {}) } : {}),
      });
    }
  }
  return displays;
}

/** A pub of the UK layer in the shape this read takes. */
export function slimBasePub(pub: UkBasePub): SlimVenue {
  return {
    id: pub.id, name: pub.name, borough: "", lat: pub.lat, lng: pub.lng, kind: pub.kind,
    cheapestPrice: pub.listedPint ? pub.listedPint[0] / 100 : null, hasRecordedPrice: Boolean(pub.listedPint),
  };
}

async function readHeldLogs(venueId: string) {
  const now = Date.now();
  const [drops, community] = await Promise.all([
    heldPricedDropsByVenue([venueId]),
    readCommunityPriceCategoryIndex([BUNDLE_DEFAULT_CATEGORY], now),
  ]);
  if (community.degraded) throw new Error("Logged pint prices unavailable");
  return {
    rows: community.prices.filter((price) => price.venueId === venueId),
    drop: pintTrustSignalFields(pintTrustFor(drops.get(venueId) ?? [], now)),
  };
}

/** The newest pint report at a curated pub. Its price record on the page gives the Pint Drops, so one log gets one sentence. */
export async function readVenueReport(venueId: string): Promise<readonly number[]> {
  const { rows, drop } = await readHeldLogs(venueId);
  const inRecord = [drop.provisionalContributorPrice, ...(drop.disputedPrices?.prices ?? [])];
  return rows.filter((row) => !row.fromPub).map((row) => row.priceGbp).filter((priceGbp) => !inRecord.includes(priceGbp));
}

/** What drinkers logged at a pub of the UK layer, in the order of its sheet. The page prints it below a different price. */
export async function readBasePubLog(pub: UkBasePub): Promise<readonly number[]> {
  const { lead, note, dropNote } = basePubPrice({
    ...await readHeldLogs(pub.id),
    listed: null,
    listedOnRecord: Boolean(pub.listedPint),
    estimate: pub.estimate ? { ...pub.estimate, basis: `${pub.estimate.basis}:${pub.estimate.detail}` } : null,
    presence: "absent",
    readsAnswered: true,
  });
  return note ? [note.priceGbp] : dropNote ?? (lead.kind === "logged" && !lead.report?.fromPub ? [lead.priceGbp] : []);
}

/** The price of one curated pub by its id. Null when the map shows none. */
export async function readVenuePintDisplay(
  venueId: string,
  options?: PintDisplayOptions,
): Promise<VenuePintDisplay | null> {
  const pin = await lookupCanonicalVenue(venueId);
  if (pin.status === "unavailable") throw new Error("Venue index unavailable");
  if (pin.status !== "found") return null;
  return (await readVenuePintDisplays([pin.slimVenue], options)).get(pin.slimVenue.id) ?? null;
}
