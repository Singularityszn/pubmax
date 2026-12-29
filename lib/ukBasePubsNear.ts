import type { CheapestPintRow } from "@/lib/cheapestPintScope";
import type { PriceCurrency } from "@/lib/formatGbp";
import { basePubPint } from "@/lib/loggedPints";
import { boundsForRadius } from "@/lib/slimShards";
import { createUkBaseLoader, type UkBasePub } from "@/lib/ukBasePubs";

/** Named pubs on the map cells around a point, or null when a cell could not be read. */
export async function readBasePubsNear(lat: number, lng: number, km: number): Promise<UkBasePub[] | null> {
  const read = await createUkBaseLoader().pubsForBounds(boundsForRadius(lat, lng, km));
  return read.status === "ready" ? read.pubs.filter((pub) => !pub.unnamed && pub.kind === "pub") : null;
}

/** The cheapest list takes pounds. A local comparison requests the starting pub's currency. */
export function basePubPintRow(pub: UkBasePub, currency: PriceCurrency = "GBP"): CheapestPintRow | null {
  if ((pub.currency ?? "GBP") !== currency) return null;
  const pint = basePubPint(pub);
  if (!pint) return null;
  const [pence, on] = pint;
  return { id: pub.id, name: pub.name, area: pub.address, priceGbp: pence / 100, on, at: [pub.lat, pub.lng] };
}
