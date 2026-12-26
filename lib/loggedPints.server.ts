import "server-only";

import { readCommunityPriceCategoryIndex } from "@/lib/communityPriceStore";
import { CRAWL_PINT_DROP_SOURCE, PUB_SENT_SOURCE } from "@/lib/crawlPriceEvidence";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
import { heldPricedDropsByVenue } from "@/lib/publicPintDropPrices.server";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import type { SlimVenue } from "@/lib/venuesSlim";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { readVenuePintDisplays, slimBasePub } from "@/lib/venuePintDisplay.server";

/** The pubs where the map shows a pint that a drinker logged or the pub sent, in place of the listed one. Rejects when the logs cannot be read. */
export async function readLoggedPints(): Promise<NearPriceTrustItem[]> {
  const [drops, community] = await Promise.all([
    heldPricedDropsByVenue("all"),
    readCommunityPriceCategoryIndex([BUNDLE_DEFAULT_CATEGORY]),
  ]);
  if (community.degraded) throw new Error("Logged pint prices unavailable");
  const ids = new Set([...drops.keys(), ...community.prices.map((price) => price.venueId)]);
  const [pins, basePubs] = await Promise.all([
    Promise.all([...ids].filter((id) => !isNationalBaseVenueId(id)).map((id) => lookupCanonicalVenue(id))),
    lookupUkBasePubs([...ids].filter(isNationalBaseVenueId)),
  ]);
  const bases = [...basePubs.values()];
  if ([...pins, ...bases].some((pub) => pub.status === "unavailable")) throw new Error("Venue index unavailable");
  const venues = [
    ...pins.flatMap((pin) => (pin.status === "found" ? [pin.slimVenue] : [])),
    ...bases.flatMap((base) => (base.status === "ready" ? [slimBasePub(base.pub)] : [])),
  ];
  return loggedPintsForVenues(venues);
}

/** The same public prices for a known set of stops, without looking up every pub with a log. */
export async function loggedPintsForVenues(venues: readonly SlimVenue[]): Promise<NearPriceTrustItem[]> {
  const shown = await readVenuePintDisplays(venues, { heldLogs: true });
  return [...shown].flatMap(([venueId, { priceGbp, loggedAt, confirmed, fromPub }]) =>
    loggedAt ? [{
      venueId, price: priceGbp, publisher: fromPub ? PUB_SENT_SOURCE : CRAWL_PINT_DROP_SOURCE, observedAt: loggedAt,
      confirmed: confirmed ?? fromPub,
    }] : [],
  );
}
