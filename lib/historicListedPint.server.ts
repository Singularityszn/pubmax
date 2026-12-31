import "server-only";

import type { HistoricPub } from "@/lib/historic";
import { readPublishedPubPrice } from "@/lib/publishedPubPrice.server";
import { heldPubPrices } from "@/lib/pubSentPrices.server";
import { getPricedVenues } from "@/lib/venuePriceIndex";
import { withinWait } from "@/lib/withinWait";

/** The pint a historic pub's page prints. Null when a good read holds none, undefined when nothing was read. */
export async function historicListedPint(pub: Pick<HistoricPub, "venueId" | "venueStatus">) {
  if (!pub.venueId || pub.venueStatus) return undefined;
  const venue = (await getPricedVenues().catch(() => [])).find((row) => row.id === pub.venueId);
  if (!venue || venue.retired) return undefined;
  const { prices, publishedPrice } = await readPublishedPubPrice(venue, await withinWait(heldPubPrices(venue.id), []));
  if (prices.status === "unavailable") return undefined;
  return publishedPrice.publishedPint;
}
