import { describe, expect, it, vi } from "vitest";
import { __resetMemoryProfileWithdrawals } from "@/lib/accountPublicAccess.server";

type Actors = { ALICE: string; BOB: string; CAROL: string; DAVE: string; BEARER_ALICE: string; BEARER_BOB: string; BEARER_CAROL: string; BEARER_DAVE: string };
type Dependencies = {
  actors: Actors;
  truth(statement: string): string;
  visibleRows(role: "anon" | "authenticated", sub: string | null, statement: string): number;
  request(path: string, options?: { bearer?: string; body?: Record<string, unknown>; method?: string; headers?: Record<string, string> }): Request;
};

export function listingRsvpPermissionCases({ actors: ACTORS, truth, visibleRows, request }: Dependencies): void {
  const { ALICE, BOB, CAROL, DAVE } = ACTORS;
describe("listing RSVPs: the account, the friend and the count", () => {
  const occurrence = { listingId: "matrix-quiz", venueId: "node/123456", startsAt: new Date(Date.now() + 86_400_000).toISOString() };
  const occurrenceKey = JSON.stringify([occurrence.listingId, occurrence.venueId, occurrence.startsAt]);
  const url = `/api/listing-rsvps?occurrences=${encodeURIComponent(JSON.stringify([occurrence]))}`;

  it("returns only own status, unblocked friends and the total through the real route", async () => {
    const { GET } = await import("@/app/api/listing-rsvps/route");
    truth(`insert into public.listing_rsvps(user_id,occurrence_key,status) values
      ('${ALICE}','${occurrenceKey}','going'),('${BOB}','${occurrenceKey}','going'),('${CAROL}','${occurrenceKey}','maybe')`);
    expect((await GET(request(url))).status).toBe(401);
    const alice = await GET(request(url, { bearer: ACTORS.BEARER_ALICE }));
    expect(alice.status).toBe(200);
    expect(await alice.json()).toEqual({ summaries: [{ occurrence, status: "going", goingCount: 2, matesGoing: ["bobpm"] }] });
    truth(`update auth.users set banned_until=now()+interval '1 day' where id='${BOB}'`);
    __resetMemoryProfileWithdrawals();
    try {
      const filtered = await (await GET(request(url, { bearer: ACTORS.BEARER_ALICE }))).json();
      expect(filtered.summaries[0].matesGoing).toEqual([]);
    } finally {
      truth(`update auth.users set banned_until=null where id='${BOB}'`);
      __resetMemoryProfileWithdrawals();
    }
    for (const bearer of [ACTORS.BEARER_CAROL, ACTORS.BEARER_DAVE]) {
      const response = await GET(request(url, { bearer }));
      const body = await response.json();
      expect(body.summaries[0].matesGoing).toEqual([]);
      expect(body.summaries[0].goingCount).toBe(2);
      expect(JSON.stringify(body)).not.toMatch(/alicepm|bobpm/);
    }
    expect(visibleRows("authenticated", ALICE, `select count(*) from public.listing_rsvps where occurrence_key='${occurrenceKey}'`)).toBe(0);
    expect(visibleRows("authenticated", DAVE, "select count(*) from public.listing_rsvps")).toBe(0);
  });

  it("writes the bearer account only and refuses cross-site and invented occurrences", async () => {
    const { PUT } = await import("@/app/api/listing-rsvps/route");
    const { whatsOnListingStore } = await import("@/lib/whatsOnListingStore");
    await whatsOnListingStore().replaceKind("quiz", [{
      id: occurrence.listingId, venueId: occurrence.venueId, startsAt: occurrence.startsAt,
      placeName: "Matrix pub", kind: "quiz", title: "Matrix quiz", confidence: "listed",
      source: { label: "Matrix pub", url: "https://example.com/quiz" }, observedAt: new Date().toISOString(),
    }], new Date().toISOString());
    const body = { occurrence, status: "maybe" };
    expect((await PUT(request("/api/listing-rsvps", { method: "PUT", body }))).status).toBe(401);
    expect((await PUT(request("/api/listing-rsvps", { method: "PUT", body, bearer: ACTORS.BEARER_ALICE,
      headers: { origin: "https://other.example" } }))).status).toBe(403);
    expect((await PUT(request("/api/listing-rsvps", { method: "PUT", body: { ...body, userId: BOB }, bearer: ACTORS.BEARER_ALICE }))).status).toBe(400);
    const written = await PUT(request("/api/listing-rsvps", { method: "PUT", body, bearer: ACTORS.BEARER_ALICE }));
    expect(written.status).toBe(200);
    expect((await written.json()).summary.status).toBe("maybe");
    expect(truth(`select status from public.listing_rsvps where user_id='${BOB}' and occurrence_key='${occurrenceKey}'`)).toBe("going");
    expect((await PUT(request("/api/listing-rsvps", { method: "PUT", bearer: ACTORS.BEARER_ALICE,
      body: { ...body, occurrence: { ...occurrence, listingId: "invented" } } }))).status).toBe(404);
    const manchester = { ...occurrence, listingId: "matrix-manchester-quiz", venueId: "venue-mcr-123" };
    await whatsOnListingStore().replaceKind("quiz", [{
      id: manchester.listingId, venueId: manchester.venueId, startsAt: manchester.startsAt,
      placeName: "Manchester pub", lat: 53.4808, lng: -2.2426,
      kind: "quiz", title: "Manchester quiz", confidence: "listed",
      source: { label: "Manchester pub", url: "https://example.com/manchester" }, observedAt: new Date().toISOString(),
    }], new Date().toISOString());
    const cityReply = await PUT(request("/api/listing-rsvps", { method: "PUT", bearer: ACTORS.BEARER_ALICE,
      body: { occurrence: manchester, status: "going" } }));
    expect(cityReply.status).toBe(200);
    expect((await cityReply.json()).summary.status).toBe("going");
    truth(`delete from public.listing_rsvps where user_id='${ALICE}'`);
    truth(`delete from public.listing_rsvps where occurrence_key='${occurrenceKey}'`);
  });

  it("keeps listing Going and Plan Maybe separate from a live Crew request, arrival and removal", async () => {
    const { GET, PUT } = await import("@/app/api/listing-rsvps/route");
    const { requireVerifiedSocialActor } = await import("@/lib/socialAccessServer");
    const { createSocialCrewStore } = await import("@/lib/socialCrewStore");
    const { hashPlanMemberToken } = await import("@/lib/planStore");
    const { inviteRsvpSubmitterHash } = await import("@/lib/planInviteRsvpAccount.server");
    const { rsvpStore } = await import("@/lib/planInviteRsvpStore");
    const { whatsOnListingStore } = await import("@/lib/whatsOnListingStore");
    const bearer = ACTORS.BEARER_BOB;
    const host = await requireVerifiedSocialActor(request(url, { bearer: ACTORS.BEARER_ALICE }));
    const guest = await requireVerifiedSocialActor(request(url, { bearer }));
    if (!host.ok || !guest.ok) throw new Error("Missing Social actors");
    const startsAt = new Date(Date.now() + 60_000).toISOString();
    const night = { listingId: "crew-quiz", venueId: "venue-xjf3n0", startsAt };
    const keyFilter = `user_id='${BOB}' and occurrence_key='${JSON.stringify([night.listingId, night.venueId, startsAt])}'`;
    const path = `/api/listing-rsvps?night=${encodeURIComponent(JSON.stringify(night))}`;
    const read = async () => {
      const response = await GET(request(path, { bearer }));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      return response.json();
    };
    await whatsOnListingStore().replaceKind("quiz", [{
      id: night.listingId, venueId: night.venueId, startsAt, kind: "quiz", title: "Quiz", placeName: "Venue Two",
      source: { label: "Test pub", url: "https://example.com/quiz" }, confidence: "listed", observedAt: new Date().toISOString(),
    }], new Date().toISOString());
    const planId = crypto.randomUUID();
    const id = crypto.randomUUID();
    const key = () => crypto.randomUUID();
    const hostCapability = key();
    truth(`insert into public.plans(id,title,start_time,status,owner_user_id) values
        ('${planId}','Quiz team','${startsAt}','ready','${ALICE}'), ('${id}','Private night','${startsAt}','ready','${ALICE}');
      insert into public.plan_stops(plan_id,venue_id,venue_name,position) values
        ('${planId}','${night.venueId}','Venue Two',0), ('${id}','venue-1f5ygjb','Private pub',0);
      insert into public.plan_crew_members(plan_id,name,token_hash,user_id,status,joined_at,updated_at,can_collaborate)
        values ('${planId}','Private host','${hashPlanMemberToken(hostCapability)}','${ALICE}','in',now(),now(),true);`);
    const store = createSocialCrewStore();
    const { crewId } = await store.openWithPlan(host.actor, {
      planId, hostCapability, capacity: 6, description: "Quiz team", meetingVenueId: night.venueId, idempotencyKey: key(),
    });
    if (!crewId) throw new Error("Crew unavailable");
    const going = await PUT(request("/api/listing-rsvps", { method: "PUT", bearer, body: { occurrence: night, status: "going" } }));
    expect((await going.json()).summary.status).toBe("going");
    const hash = inviteRsvpSubmitterHash(BOB);
    await rsvpStore().upsert(id, hash, "Private guest", "maybe", undefined, BOB);
    const plans = [{ id, title: "Private night", startsAt: expect.any(String), status: "maybe" }];
    const item = { crewId, title: "Quiz team", startsAt: expect.any(String) };
    expect(await read()).toEqual({ plans, crews: [{ ...item, status: "available" }] });
    const { requestId } = await store.requestJoin(guest.actor, { crewId, action: "request", idempotencyKey: key() });
    if (!requestId) throw new Error("Request unavailable");
    expect(await read()).toEqual({ plans, crews: [{ ...item, status: "pending" }] });
    const { memberId } = await store.decideJoin(host.actor, { crewId, requestId, decision: "accept", idempotencyKey: key() });
    if (!memberId) throw new Error("Member unavailable");
    expect(await read()).toEqual({ plans, crews: [{ ...item, status: "member", arrival: expect.stringMatching(/^(open|closed)$/) }] });
    expect(await (await GET(request(path, { bearer: ACTORS.BEARER_CAROL }))).json()).toEqual({ plans: [], crews: [] });
    expect((await GET(request(path))).status).toBe(401);
    const { POST: arrive } = await import("@/app/api/social/crews/[crewId]/arrival/route");
    const markHere = () => arrive(request(`/api/social/crews/${crewId}/arrival`, {
      method: "POST", bearer, body: { here: true },
    }), { params: Promise.resolve({ crewId }) });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(startsAt) });
    try {
      expect((await markHere()).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
    expect(await read()).toEqual({ plans, crews: [{ ...item, status: "member", arrival: "here" }] });
    await store.removeMember(host.actor, { crewId, memberId, idempotencyKey: key() });
    expect(await read()).toEqual({ plans, crews: [] });
    expect((await markHere()).status).toBe(404);
    expect(truth(`select status from public.listing_rsvps where ${keyFilter}`)).toBe("going");
    truth(`delete from public.listing_rsvps where ${keyFilter};
      delete from public.plans where id in ('${planId}','${id}');`);
  });
});

}
