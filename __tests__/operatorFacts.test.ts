import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Operator facts (launch plan 1 Nov 2026, section 7 item 1): the pure reading
// rules, the memory store, and the two routes end to end. An ACCEPTED proposal
// persists as a published fact the venue sheet reads; a pending or declined one
// never shows; a decline after an accept withdraws it; the public read carries
// no account id. Supabase is pinned unconfigured so the memory stores answer.

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});

const auth = vi.hoisted(() => ({ identity: null as { id: string; email: string | null } | null }));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: () => Promise.resolve(auth.identity),
}));

import { GET as getFacts } from "@/app/api/operator-facts/route";
import { POST } from "@/app/api/operator-proposals/route";
import {
  operatorServiceDay,
  tonightOperatorFacts,
  venueSheetOperatorFacts,
  type OperatorFact,
} from "@/lib/operatorFacts";
import { __resetOperatorFacts, memoryOperatorFactsStore } from "@/lib/operatorFactsStore";
import { validateOperatorProposal, type OperatorProposal } from "@/lib/operatorProposals";
import { __resetOperatorProposals, memoryOperatorProposalStore } from "@/lib/operatorProposalsStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetVenueOperators, memoryVenueOperatorStore } from "@/lib/venueOperatorsStore";

// 19:00 London on Sunday 1 November 2026 (GMT).
const NOW = Date.parse("2026-11-01T19:00:00.000Z");
const TONIGHT = "2026-11-01";

function fact(over: Partial<OperatorFact> = {}): OperatorFact {
  return {
    id: "fact-1",
    proposalId: "proposal-1",
    venueId: "venue-synthetic",
    accountId: "acct-secret",
    kind: "event",
    title: "Quiz night",
    body: null,
    field: null,
    when: "8pm",
    onDate: null,
    publishedAt: "2026-10-30T12:00:00.000Z",
    withdrawnAt: null,
    ...over,
  };
}

function proposal(over: Partial<OperatorProposal> = {}): OperatorProposal {
  return {
    id: "proposal-1",
    venueId: "venue-synthetic",
    accountId: "acct-1",
    type: "event",
    payload: { title: "Quiz night", startsAt: "Thursdays, 8pm" },
    status: "pending",
    createdAt: "2026-10-30T12:00:00.000Z",
    ...over,
  };
}

describe("the proposal's one-night date", () => {
  it("requires a service day for a deal of the day without changing standing offers", () => {
    const offer = { title: "After-work offer", body: "4–6pm; selected cask ales" };
    const submit = (payload: object) => validateOperatorProposal({ venueId: "v1", type: "offer", payload }, "acct-1");
    expect(submit({ ...offer, oneDay: true }).ok).toBe(false);
    expect(submit({ ...offer, oneDay: true, onDate: TONIGHT })).toMatchObject({
      ok: true, fields: { payload: { ...offer, onDate: TONIGHT } },
    });
    expect(submit(offer).ok).toBe(true);
    expect(submit({ ...offer, oneDay: true, onDate: "2026-02-30" })).toEqual({
      ok: false, error: "Pick a real date, or leave the date empty.",
    });
    expect(submit({ body: offer.body, oneDay: true, onDate: TONIGHT })).toEqual({
      ok: false, error: "An offer needs a title and the details.",
    });
  });
});

describe("operator fact reading rules", () => {
  it("shows the venue sheet published facts only, and a dated one until its night is over", () => {
    const shown = venueSheetOperatorFacts(
      [
        fact({ id: "standing", onDate: null, publishedAt: "2026-10-01T10:00:00.000Z" }),
        fact({ id: "tonight", onDate: TONIGHT, publishedAt: "2026-10-31T10:00:00.000Z" }),
        fact({ id: "next-week", onDate: "2026-11-08", publishedAt: "2026-10-30T10:00:00.000Z" }),
        fact({ id: "last-week", onDate: "2026-10-25" }),
        fact({ id: "withdrawn", withdrawnAt: "2026-10-31T12:00:00.000Z" }),
        fact({ id: "old-price", kind: "correction", field: "Guinness, pint", onDate: null, publishedAt: "2026-09-02T10:00:00.000Z" }),
        fact({ id: "new-price", kind: "correction", field: "Guinness, pint", onDate: null, publishedAt: "2026-09-20T10:00:00.000Z" }),
      ],
      NOW,
    );
    expect(shown.map((f) => f.id)).toEqual(["tonight", "next-week", "standing", "new-price"]);
  });

  it("gives Tonight only events and offers dated for this London service day", () => {
    const rows = [
      fact({ id: "event-tonight", onDate: TONIGHT }),
      fact({ id: "offer-tonight", kind: "offer", onDate: TONIGHT }),
      fact({ id: "event-undated", onDate: null }),
      fact({ id: "event-tomorrow", onDate: "2026-11-02" }),
      fact({ id: "reply", kind: "response", onDate: TONIGHT }),
    ];
    expect(tonightOperatorFacts(rows, NOW).map((f) => f.id).sort()).toEqual([
      "event-tonight",
      "offer-tonight",
    ]);
    // At 02:00 on Monday the service night is still Sunday's.
    const lateNight = Date.parse("2026-11-02T02:00:00.000Z");
    expect(operatorServiceDay(lateNight)).toBe(TONIGHT);
    // At 05:00 on Monday it has turned: Sunday's rows go and Monday's is tonight's.
    expect(
      tonightOperatorFacts(rows, Date.parse("2026-11-02T05:00:00.000Z")).map((f) => f.id),
    ).toEqual(["event-tomorrow"]);
  });
});

describe("the memory operator facts store", () => {
  beforeEach(() => __resetOperatorFacts());

  it("keeps short-lived room availability out of all-day offers on Tonight and Plan stops", async () => {
    const { readPubDayFacts } = await import("@/lib/pubDayFacts.server");
    const { openingPayload } = await import("@/lib/pubOpenings");
    const venueId = "venue-17u2i1w";
    const room = openingPayload({ space: "room", time: "21:00", seats: "12", onDate: TONIGHT, fee: "60" }, NOW)!;
    const deal = { title: "Pie night", body: "Selected pies", onDate: TONIGHT, oneDay: true };
    for (let index = 0; index < 50; index++) {
      await memoryOperatorFactsStore.publish(proposal({ id: "room-" + index, venueId, type: "offer", payload: room }), NOW + index + 1);
    }
    await memoryOperatorFactsStore.publish(proposal({ id: "deal", venueId, type: "offer", payload: deal }), NOW);
    const read = await readPubDayFacts(TONIGHT, "offer", [venueId]);
    expect(read.facts.map((row) => row.title)).toEqual([deal.title]);
  });

  it("withdraws a published fact so no read returns it", async () => {
    await memoryOperatorFactsStore.publish(proposal({ payload: { title: "Quiz", startsAt: "8pm", onDate: TONIGHT } }), NOW);
    expect((await memoryOperatorFactsStore.listPublishedForDay(TONIGHT)).facts).toHaveLength(1);
    expect(await memoryOperatorFactsStore.withdraw("proposal-1", NOW)).toBe(true);
    expect(await memoryOperatorFactsStore.withdraw("proposal-1", NOW)).toBe(false);
    expect((await memoryOperatorFactsStore.listPublishedForVenue("venue-synthetic")).facts).toEqual([]);
    expect((await memoryOperatorFactsStore.listPublishedForDay(TONIGHT)).facts).toEqual([]);
  });
});

// ── The routes, end to end ──────────────────────────────────────────────────

function post(body: unknown, admin = false): Request {
  const request = new Request("http://localhost/api/operator-proposals", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
    body: JSON.stringify(body),
  });
  if (admin) request.headers.set("x-admin-token", "test-admin-secret");
  return request;
}

async function sheet(venueId: string): Promise<{ status: string; facts: Record<string, unknown>[] }> {
  const res = await getFacts(
    new Request(`http://localhost/api/operator-facts?venueId=${encodeURIComponent(venueId)}`),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as { status: string; facts: Record<string, unknown>[] };
}

async function propose(body: unknown): Promise<string> {
  const res = await POST(post(body));
  expect(res.status).toBe(201);
  return ((await res.json()) as { proposal: { id: string } }).proposal.id;
}

describe("accepting, declining and reading operator facts", () => {
  beforeEach(async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.ADMIN_TOKEN = "test-admin-secret";
    __resetOperatorProposals();
    __resetOperatorFacts();
    __resetVenueOperators();
    __resetPintDrops();
    auth.identity = { id: "acct-1", email: null };
    const claim = await memoryVenueOperatorStore.claim({
      accountId: "acct-1",
      venueId: "v1",
      evidenceKind: "email-domain",
      evidenceNote: "domain",
    });
    await memoryVenueOperatorStore.setState(claim.id, "verified", claim.createdAt);
  });

  afterEach(() => vi.clearAllMocks());

  it("an accepted proposal persists and the venue sheet reads it", async () => {
    const id = await propose({ venueId: "v1", type: "event", payload: { title: "Quiz night", startsAt: "Thursdays, 8pm" } });
    const res = await POST(post({ action: "accept", id }, true));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { fact: Record<string, unknown>; materialized: { authority: string } };
    expect(body.materialized.authority).toBe("operator");
    expect(body.fact).toMatchObject({ kind: "event", title: "Quiz night", when: "Thursdays, 8pm" });
    expect(body.fact).not.toHaveProperty("accountId");

    const read = await sheet("v1");
    expect(read.status).toBe("ready");
    expect(read.facts).toHaveLength(1);
    expect(read.facts[0]).toMatchObject({ kind: "event", title: "Quiz night", venueId: "v1" });
    // No account id and no proposal id reach a reader.
    expect(JSON.stringify(read)).not.toContain("acct-1");
    expect(JSON.stringify(read)).not.toContain(id);
  });

  it("a pending proposal never shows", async () => {
    await propose({ venueId: "v1", type: "offer", payload: { title: "Two for one", body: "Cask ales" } });
    expect((await sheet("v1")).facts).toEqual([]);
  });

  it("a declined proposal never shows, and a decline after an accept takes it down", async () => {
    const declined = await propose({ venueId: "v1", type: "response", payload: { body: "Thanks, sorted." } });
    expect((await POST(post({ action: "decline", id: declined }, true))).status).toBe(200);
    expect((await sheet("v1")).facts).toEqual([]);

    const accepted = await propose({ venueId: "v1", type: "correction", payload: { field: "Hours", body: "Till 1am" } });
    expect((await POST(post({ action: "accept", id: accepted }, true))).status).toBe(200);
    expect((await sheet("v1")).facts).toHaveLength(1);
    expect((await POST(post({ action: "decline", id: accepted }, true))).status).toBe(200);
    expect((await sheet("v1")).facts).toEqual([]);
    expect(await memoryOperatorProposalStore.listAcceptedForVenue("v1")).toEqual([]);
  });
});

it("only shows the pub's exact opening until the earlier of its time and the freshness limit", async () => {
  const { openingPayload, publishedOpening } = await import("@/lib/pubOpenings");
  const now = Date.parse("2026-07-11T16:00:00Z");
  const input = { space: "room", seats: "12", time: "17:15", onDate: "2026-07-11", fee: "60" };
  const payload = openingPayload(input, now)!;
  const fact = { ...payload, kind: "offer", publishedAt: new Date(now).toISOString() };
  expect(publishedOpening(fact, now)).toMatchObject({ space: "room", seats: 12, time: "17:15", fee: 6000 });
  expect(publishedOpening(fact, now + 15 * 60_000)).toBeNull();
  expect(publishedOpening({ ...fact, body: "No rooms left" }, now)).toBeNull();
  expect(openingPayload({ ...input, fee: "" }, now)).toBeNull();
  expect(openingPayload({ ...input, seats: "0" }, now)).toBeNull();
  const later = openingPayload({ ...input, space: "table", time: "19:30", fee: "" }, now)!;
  expect(publishedOpening({ ...fact, ...later }, now + 30 * 60_000)).toBeNull();
  expect(publishedOpening({ ...fact, ...later, publishedAt: new Date(now + 31 * 60_000).toISOString() }, now + 31 * 60_000)).toBeNull();
});
