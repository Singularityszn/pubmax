import "server-only";

import { offerPlaces } from "@/lib/offerPlaces.server";
import type { PubDayFact, PubDayKind } from "@/lib/operatorFacts";
import { enabledCityContainingPoint } from "@/lib/cities";
import { OPENING_PREFIX, publishedOpening, type PubOpening } from "@/lib/pubOpenings";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import { resolveBookingAction } from "@/lib/venueExternalActions";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { toPublicOperatorFact } from "@/lib/operatorFacts";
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

export async function readPubOpenings(day: string, now: number) {
  const read = await operatorFactsStore().listPublishedForDay(day, ["offer"], undefined, "openings");
  const degraded = { status: "degraded", slots: [] };
  if (read.status !== "ready") return degraded;
  const reports = read.facts.flatMap(fact => {
    if (fact.onDate !== day || fact.withdrawnAt !== null) return [];
    const slot = publishedOpening(toPublicOperatorFact(fact), now);
    return slot ? [{ id: fact.venueId, slot }] : [];
  });
  if (!reports.length) return { status: "ready", slots: [] };
  const aliases = await loadVenueAliasResolver();
  if (aliases.status !== "ready") return degraded;
  const current = reports.map(({ id, slot }) => ({ id: aliases.canonical(id), slot }));
  const ids = [...new Set(current.map(row => row.id))].filter(id => !isVerifiedClosedVenue(id));
  const venues = new Map<string, Awaited<ReturnType<typeof lookupVenueDetail>>>();
  for (let start = 0; start < ids.length; start += 4) {
    await Promise.all(ids.slice(start, start + 4).map(async id => {
      venues.set(id, await lookupVenueDetail(id));
    }));
  }
  const slots: PubOpening[] = [];
  const seen = new Set<string>();
  for (const { id, slot } of current) {
    const result = venues.get(id);
    if (result?.status === "unavailable") return degraded;
    if (result?.status !== "found" || result.venue.id !== id || !isPublicRankablePub(result.venue)) continue;
    const key = [id, slot.space, slot.time, slot.seats].join("/");
    if (seen.has(key)) continue;
    seen.add(key);
    const venue = result.venue;
    const link = resolveBookingAction({ name: venue.name, bookingUrl: venue.bookingLink, websiteUrl: venue.website, areaHint: venue.address });
    const town = enabledCityContainingPoint(venue.latitude, venue.longitude)?.displayName ?? venue.primaryBorough;
    slots.push({ ...slot, town, venueId: id, name: venue.name, area: venue.primaryBorough, lat: venue.latitude,
      lng: venue.longitude, href: link.tier === "search" ? "" : link.href, direct: link.tier === "direct" });
  }
  return { status: "ready", slots };
}
