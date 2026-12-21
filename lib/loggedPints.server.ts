import "server-only";

import { readCommunityPriceCategoryIndex } from "@/lib/communityPriceStore";
import { CRAWL_PINT_DROP_SOURCE } from "@/lib/crawlPriceEvidence";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
import { heldPricedDropsByVenue } from "@/lib/publicPintDropPrices.server";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { readVenuePintDisplays } from "@/lib/venuePintDisplay.server";

/** The pubs where the map shows a drinker's logged pint in place of the listed one. Rejects when the logs cannot be read. */
export async function readLoggedPints(): Promise<NearPriceTrustItem[]> {
  const [drops, community] = await Promise.all([
    heldPricedDropsByVenue("all"),
    readCommunityPriceCategoryIndex([BUNDLE_DEFAULT_CATEGORY]),
  ]);
  if (community.degraded) throw new Error("Logged pint prices unavailable");
  const ids = new Set([...drops.keys(), ...community.prices.map((price) => price.venueId)]);
  const pins = await Promise.all([...ids].map((id) => lookupCanonicalVenue(id)));
  if (pins.some((pin) => pin.status === "unavailable")) throw new Error("Venue index unavailable");
  const venues = pins.flatMap((pin) => (pin.status === "found" ? [pin.slimVenue] : []));
  const shown = await readVenuePintDisplays(venues, { heldLogs: true });
  return [...shown].flatMap(([venueId, { priceGbp, loggedAt }]) =>
    loggedAt ? [{ venueId, price: priceGbp, publisher: CRAWL_PINT_DROP_SOURCE, observedAt: loggedAt }] : [],
  );
}
