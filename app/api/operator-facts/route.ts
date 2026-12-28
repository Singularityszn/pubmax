// What a pub has said about itself, as published by a moderator's acceptance
// of a verified operator's proposal (launch plan 1 Nov 2026, section 7 item 1).
//
//   GET ?openings=<YYYY-MM-DD> -> 200 { status, slots }: fresh tables and rooms only.
//   GET ?venueId=<id>       -> 200 { status, facts }
//   GET ?day=<YYYY-MM-DD>&kind=<event|offer> -> 200 { status, facts }: every pub's event or deal dated for
//       one day this week, for Tonight. A missing kind means a deal. `&venues=<id,id>` keeps only
//       those pubs, for the stops of one plan.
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
// Nothing is cached, so a withdrawal is gone on the next open. A store that
// cannot answer says `degraded` with no facts, never an empty pub. One pub's
// read spends no rate limit. The day read looks up many pubs, so it does.

import { enabledCityContainingPoint } from "@/lib/cities";
import { publishedOpening, type PubOpening } from "@/lib/pubOpenings";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { resolveBookingAction } from "@/lib/venueExternalActions";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { deriveCommunityPriceActor } from "@/lib/communityPriceActor";
import { operatorServiceDay, toPublicOperatorFact, venueSheetOperatorFacts } from "@/lib/operatorFacts";
import { operatorFactsStore } from "@/lib/operatorFactsStore";
import { offerDays } from "@/lib/operatorOffers";
import { isLimited } from "@/lib/pintDrops";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { readPubDayFacts } from "@/lib/pubDayFacts.server";
import { resolveCanonicalVenueId } from "@/lib/venueAliases";

export const runtime = "nodejs";

const VENUE_ID_MAX = 120;

async function limitDayRead(request: Request) {
  const key = "pub-day-deals:" + (deriveCommunityPriceActor(request) ?? "anon");
  if (await isLimited(key, key, 60, 60_000, { read: true })) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }
  return null;
}

async function openings(request: Request, day: string, now: number) {
  if (!offerDays(now).includes(day)) return publicApiError("Choose a day this week.", "INVALID_REQUEST", 400);
  try {
    const limited = await limitDayRead(request);
    if (limited) return limited;
    const read = await operatorFactsStore().listPublishedForDay(day, ["offer"], undefined, "openings");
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

async function dayFacts(request: Request, day: string, kind: string, rawVenues: string | null): Promise<Response> {
  const now = Date.now();
  // After midnight the night that is still on is yesterday's date.
  if (!offerDays(now).includes(day) && day !== operatorServiceDay(now)) {
    return publicApiError("Choose a day this week.", "INVALID_REQUEST", 400);
  }
  if (kind !== "event" && kind !== "offer") return publicApiError("Ask for events or deals.", "INVALID_REQUEST", 400);
  const venues = rawVenues === null ? undefined : [...new Set(rawVenues.split(",").map((id) => id.trim()).filter(Boolean))];
  if (venues && (!venues.length || venues.length > MAX_PLAN_STOP_COUNT || venues.some((id) => id.length > VENUE_ID_MAX))) {
    return publicApiError("Ask for the pubs on one plan.", "INVALID_REQUEST", 400);
  }
  try {
    const limited = await limitDayRead(request);
    if (limited) return limited;
    return jsonNoStore(await readPubDayFacts(day, kind, venues), { status: 200 });
  } catch {
    return jsonNoStore({ status: "degraded", facts: [] }, { status: 200 });
  }
}

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const openingDay = params.get("openings");
  if (openingDay !== null) return openings(request, openingDay, Date.now());
  const day = params.get("day");
  if (day !== null) return dayFacts(request, day, params.get("kind") ?? "offer", params.get("venues"));
  const rawVenue = params.get("venueId")?.trim() ?? "";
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
