import "server-only";

import { offerPlaces } from "@/lib/offerPlaces.server";
import type { PubDayFact, PubDayKind } from "@/lib/operatorFacts";
import { OPENING_PREFIX } from "@/lib/pubOpenings";
import { operatorFactsStore } from "@/lib/operatorFactsStore";
import { loadVenueAliasResolver, storedVenueIds } from "@/lib/venueAliases";

/**
 * The published events or deals that pubs dated for this London day, newest first and capped by the
 * store, with the pub's name and place.
 * One whose pub has closed or cannot be named is left out. A list that cannot answer says `degraded`.
 * `venueIds` keeps only those pubs, under any id they were stored with.
 */
export async function readPubDayFacts(day: string, kind: PubDayKind, venueIds?: readonly string[]): Promise<{ status: "ready" | "degraded"; facts: PubDayFact[] }> {
  const stored = venueIds && [...new Set((await Promise.all(venueIds.map(storedVenueIds))).flat())];
  const read = await operatorFactsStore().listPublishedForDay(day, [kind], stored, "day");
  // A table or room report expires within 30 minutes. Only the openings view tracks that deadline.
  const dated = read.facts.filter((fact) => fact.kind === kind && fact.onDate === day && (kind !== "offer" || !fact.body?.startsWith(OPENING_PREFIX)));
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
