// What a pub has said about itself, as published by a moderator's acceptance
// of a verified operator's proposal (launch plan 1 Nov 2026, section 7 item 1).
//
//   GET ?venueId=<id>  -> 200 { status, facts }
//
// ONLY PUBLISHED FACTS LEAVE. A pending or declined proposal has no fact, and
// a decline after an accept withdraws it (lib/operatorFactsStore.ts). The read
// projects every row through `toPublicOperatorFact`, so the operator's account
// id and the proposal id never reach a browser. A dated event or offer leaves
// once its night is over (`venueSheetOperatorFacts`).
//
// Operator-fact separation follows
// docs/rules/lib-venues-areas-listings-and-nights.md.
//
// A read is not a write, so no rate limit is spent here, and nothing is cached
// so a withdrawal is gone on the next open. A store that cannot answer says
// `degraded` with no facts, never an empty pub.

import { enabledCityContainingPoint } from "@/lib/cities";
import { offerDays } from "@/lib/operatorOffers";
import { publishedOpening, type PubOpening } from "@/lib/pubOpenings";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { resolveBookingAction } from "@/lib/venueExternalActions";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { toPublicOperatorFact, venueSheetOperatorFacts } from "@/lib/operatorFacts";
import { operatorFactsStore } from "@/lib/operatorFactsStore";
import { resolveCanonicalVenueId } from "@/lib/venueAliases";

export const runtime = "nodejs";

const VENUE_ID_MAX = 120;

async function openings(day: string, now: number) {
  if (!offerDays(now).includes(day)) return publicApiError("Choose a day this week.", "INVALID_REQUEST", 400);
  try {
    const read = await operatorFactsStore().listPublishedForDay(day);
    const slots: PubOpening[] = [];
    const seen = new Set<string>();
    for (const fact of read.facts) {
      if (fact.onDate !== day || fact.withdrawnAt !== null || isVerifiedClosedVenue(fact.venueId)) continue;
      const slot = publishedOpening(toPublicOperatorFact(fact), now);
      if (!slot) continue;
      const key = [fact.venueId, slot.space, slot.time, slot.seats].join("/");
      if (seen.has(key)) continue;
      seen.add(key);
      const venue = await getVenueDetail(fact.venueId);
      if (!venue || venue.id !== fact.venueId || !isPublicRankablePub(venue)) continue;
      const link = resolveBookingAction({ name: venue.name, bookingUrl: venue.bookingLink, websiteUrl: venue.website, areaHint: venue.address });
      const town = enabledCityContainingPoint(venue.latitude, venue.longitude)?.displayName ?? venue.primaryBorough;
      slots.push({ ...slot, town, venueId: venue.id, name: venue.name, area: venue.primaryBorough, lat: venue.latitude,
        lng: venue.longitude, href: link.tier === "search" ? "" : link.href, direct: link.tier === "direct" });
    }
    return jsonNoStore({ status: read.status, slots });
  } catch {
    return jsonNoStore({ status: "degraded", slots: [] });
  }
}

export async function GET(request: Request): Promise<Response> {
  const day = new URL(request.url).searchParams.get("openings");
  if (day !== null) return openings(day, Date.now());
  const rawVenue = new URL(request.url).searchParams.get("venueId")?.trim() ?? "";
  if (!rawVenue || rawVenue.length > VENUE_ID_MAX) {
    return publicApiError("Ask for a pub.", "INVALID_REQUEST", 400);
  }
  let venueId = rawVenue;
  try {
    venueId = await resolveCanonicalVenueId(rawVenue);
  } catch {
    // An alias table that cannot answer leaves the id as asked.
  }
  try {
    const read = await operatorFactsStore().listPublishedForVenue(venueId);
    const facts = venueSheetOperatorFacts(read.facts, Date.now()).map(toPublicOperatorFact);
    return jsonNoStore({ status: read.status, facts }, { status: 200 });
  } catch {
    // A backend that refuses to start is a read that could not answer.
    return jsonNoStore({ status: "degraded", facts: [] }, { status: 200 });
  }
}
