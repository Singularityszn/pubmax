import "server-only";

import type { HistoricPub } from "@/lib/historic";
import { readPublishedPubPrice } from "@/lib/publishedPubPrice.server";
import { heldPubPrices } from "@/lib/pubSentPrices.server";
import { getPricedVenues } from "@/lib/venuePriceIndex";
import { withinWait } from "@/lib/withinWait";

/** The pint a historic pub's page prints. Null when a good read holds none, undefined when nothing was read. */
export async function historicListedPint(
  pub: Pick<HistoricPub, "venueId" | "venueStatus">,
  window?: { firstDay: string; today: string },
) {
  if (!pub.venueId || pub.venueStatus) return undefined;
  const venue = (await getPricedVenues().catch(() => [])).find((row) => row.id === pub.venueId);
  if (!venue || venue.retired) return undefined;
  const { prices, publishedPrice, readDay } = await readPublishedPubPrice(venue, await withinWait(heldPubPrices(venue.id), []));
  if (prices.status === "unavailable") return undefined;
  // A directory read can qualify a price for the list without dating the drink on its page.
  if (window && (!readDay || readDay < window.firstDay || readDay > window.today)) return null;
  return publishedPrice.publishedPint;
}
