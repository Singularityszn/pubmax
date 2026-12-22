import { describe, expect, it } from "vitest";
import { __resetMemoryProfileWithdrawals } from "@/lib/accountPublicAccess.server";

type Actors = { ALICE: string; BOB: string; CAROL: string; DAVE: string; BEARER_ALICE: string; BEARER_CAROL: string; BEARER_DAVE: string };
type Dependencies = {
  actors: Actors;
  truth(statement: string): string;
  visibleRows(role: "anon" | "authenticated", sub: string | null, statement: string): number;
  request(path: string, options?: { bearer?: string; body?: Record<string, unknown>; method?: string; headers?: Record<string, string> }): Request;
};

export function listingRsvpPermissionCases({ actors: ACTORS, truth, visibleRows, request }: Dependencies): void {
  const { ALICE, BOB, CAROL, DAVE } = ACTORS;
describe("listing RSVPs: the account, the mate and the count", () => {
  const occurrence = { listingId: "matrix-quiz", venueId: "node/123456", startsAt: new Date(Date.now() + 86_400_000).toISOString() };
  const occurrenceKey = JSON.stringify([occurrence.listingId, occurrence.venueId, occurrence.startsAt]);
  const url = `/api/listing-rsvps?occurrences=${encodeURIComponent(JSON.stringify([occurrence]))}`;

  it("returns only own status, unblocked mates and the total through the real route", async () => {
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
});

}
