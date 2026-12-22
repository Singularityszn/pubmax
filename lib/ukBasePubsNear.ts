import type { CheapestPintRow } from "@/lib/cheapestPintScope";
import { boundsForRadius } from "@/lib/slimShards";
import { createUkBaseLoader, type UkBasePub } from "@/lib/ukBasePubs";

/** Named pubs on the map cells around a point, or null when a cell could not be read. */
export async function readBasePubsNear(lat: number, lng: number, km: number): Promise<UkBasePub[] | null> {
  const read = await createUkBaseLoader().pubsForBounds(boundsForRadius(lat, lng, km));
  return read.status === "ready" ? read.pubs.filter((pub) => !pub.unnamed && pub.kind === "pub") : null;
}

/** The pub's listed pint as the cheapest list holds it. */
export function basePubPintRow(pub: UkBasePub): CheapestPintRow | null {
  if (!pub.listedPint) return null;
  const [pence, on] = pub.listedPint;
  return { id: pub.id, name: pub.name, area: pub.address, priceGbp: pence / 100, on, at: [pub.lat, pub.lng] };
}
