import "server-only";

// A pub's approved prices set its pint on the map (docs/adr/0010-community-price-trust.md).

import { pubActor } from "@/lib/communityPrice";
import {
  listCommunityPriceObservationsForActor,
  moderateCommunityPrice,
  submitCommunityPrice,
} from "@/lib/communityPriceStore";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { isIrelandBaseId } from "@/lib/ukBasePubs";
import { approvedPubPrices, dropHeldPubPrices, pubPint } from "@/lib/pubSentPrices.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { resolveCanonicalVenueId } from "@/lib/venueAliases";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";

/**
 * Put the pub's approved pint on the map, or take it down when a decline leaves none.
 * Safe to run again: it always works from the prices approved now. THROWS when a read or the save fails.
 */
export async function savePubPint(venueId: string): Promise<void> {
  dropHeldPubPrices();
  const id = await resolveCanonicalVenueId(venueId);
  const actor = pubActor(id);
  const [sent, detail, bundle, own] = await Promise.all([
    approvedPubPrices(id), lookupVenueDetail(id),
    isIrelandBaseId(id) ? iePriceBundleRowsFor(id) : ukPriceBundleRowsFor(id),
    listCommunityPriceObservationsForActor(actor, 10),
  ]);
  if (detail.status === "unavailable" || bundle.status === "unavailable" || own.degraded) throw new Error("pub price records unavailable");
  const venue = detail.status === "found" ? detail.venue : null;
  const updates = venue ? await curatedVenuePriceUpdatesFor(venue) : null;
  if (venue && !updates) throw new Error("menu updates unavailable");

  const held = own.observations.find((row) => row.drinkCategory === "beer");
  const pint = pubPint(sent, venue, bundle.rows, updates?.drink);
  if (pint && (!held || held.priceGbp !== pint.priceGbp || pint.at > held.submittedAt)) {
    // The store keeps the newer row, so a price that a decline brings back is dated just after the one it replaces.
    const at = Math.max(pint.at, held ? held.submittedAt + 1 : 0);
    const saved = await submitCommunityPrice({ venueId: id, drinkCategory: "beer", priceGbp: pint.priceGbp, actor }, at);
    if (!saved.price) throw new Error("pub price was not saved");
  }
  const hidden = pint === null;
  if (held && held.hidden !== hidden && !await moderateCommunityPrice(held.id, hidden)) throw new Error("pub price was not updated");
}
