import "server-only";

import { offerPlaces } from "@/lib/offerPlaces.server";
import type { PubDayFact, PubDayKind } from "@/lib/operatorFacts";
import { operatorFactsStore } from "@/lib/operatorFactsStore";
import { loadVenueAliasResolver } from "@/lib/venueAliases";

/**
 * The published events or deals that pubs dated for this London day, newest first and capped by the
 * store, with the pub's name and place.
 * One whose pub has closed or cannot be named is left out. A list that cannot answer says `degraded`.
 */
export async function readPubDayFacts(day: string, kind: PubDayKind): Promise<{ status: "ready" | "degraded"; facts: PubDayFact[] }> {
  const read = await operatorFactsStore().listPublishedForDay(day, [kind]);
  const dated = read.facts.filter((fact) => fact.kind === kind && fact.onDate === day);
  if (!dated.length) return { status: read.status, facts: [] };
  const aliases = await loadVenueAliasResolver();
  if (aliases.status !== "ready") return { status: "degraded", facts: [] };
  const current = dated.map((fact) => ({ ...fact, venueId: aliases.canonical(fact.venueId) }));
  const pubs = await offerPlaces([...new Set(current.map((fact) => fact.venueId))], "operators");
  const facts: PubDayFact[] = [];
  for (const { id, venueId, title, body, when } of current) {
    const pub = pubs.get(venueId);
    if (pub && title) facts.push({ id, venueId, name: pub.name, lat: pub.lat, lng: pub.lng, title, detail: kind === "event" ? when : body });
  }
  return { status: read.status, facts };
}
