import "server-only";

import { offerPlaces } from "@/lib/offerPlaces.server";
import { isDatedOffer, type PubDayDeal } from "@/lib/operatorFacts";
import { operatorFactsStore } from "@/lib/operatorFactsStore";
import { loadVenueAliasResolver } from "@/lib/venueAliases";

/**
 * The published deals that pubs dated for this London day, newest first and capped by the store, with
 * the pub's name and place.
 * A deal whose pub has closed or cannot be named is left out. A list that cannot answer says `degraded`.
 */
export async function readPubDayDeals(day: string): Promise<{ status: "ready" | "degraded"; deals: PubDayDeal[] }> {
  const read = await operatorFactsStore().listPublishedForDay(day, ["offer"]);
  const dated = read.facts.filter(isDatedOffer);
  if (!dated.length) return { status: read.status, deals: [] };
  const aliases = await loadVenueAliasResolver();
  if (aliases.status !== "ready") return { status: "degraded", deals: [] };
  const current = dated.map((fact) => ({ ...fact, venueId: aliases.canonical(fact.venueId) }));
  const pubs = await offerPlaces([...new Set(current.map((fact) => fact.venueId))], "operators");
  const deals: PubDayDeal[] = [];
  for (const { id, venueId, title, body } of current) {
    const pub = pubs.get(venueId);
    if (pub && title) deals.push({ id, venueId, name: pub.name, lat: pub.lat, lng: pub.lng, title, terms: body });
  }
  return { status: read.status, deals };
}
