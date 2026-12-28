import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// POST/GET /api/operator-proposals — the capability boundary (only a VERIFIED
// operator of the venue can propose), the account boundary, the per-account rate
// limit, and the moderator accept/decline gate + the admin acceptance seam that
// materialises an accepted proposal into an `operator` FactSource. Supabase pinned
// unconfigured so the memory stores + in-memory limiter back the route.

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});

const auth = vi.hoisted(() => ({ identity: null as { id: string; email: string | null } | null }));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: () => Promise.resolve(auth.identity),
}));

import { GET, POST } from "@/app/api/operator-proposals/route";
import { __resetOperatorProposals, memoryOperatorProposalStore } from "@/lib/operatorProposalsStore";
import { __resetOperatorFacts, memoryOperatorFactsStore } from "@/lib/operatorFactsStore";
import { __resetVenueOperators, memoryVenueOperatorStore } from "@/lib/venueOperatorsStore";
import { londonDayKey } from "@/lib/londonHour";
import { __resetPintDrops } from "@/lib/pintDrops";

function req(body: unknown, ip = "203.0.113.6"): Request {
  return new Request("http://localhost/api/operator-proposals", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
function get(qs: string): Request {
  return new Request(`http://localhost/api/operator-proposals${qs}`, { method: "GET" });
}
function withAdmin(r: Request): Request {
  r.headers.set("x-admin-token", "test-admin-secret");
  return r;
}

// Make `accountId` a VERIFIED operator of `venueId` via the store the route reads.
async function verifyOperator(accountId: string, venueId: string): Promise<void> {
  const dto = await memoryVenueOperatorStore.claim({
    accountId,
    venueId,
    evidenceKind: "email-domain",
    evidenceNote: "domain",
  });
  await memoryVenueOperatorStore.setState(dto.id, "verified", dto.createdAt);
}

const correction = { venueId: "v1", type: "correction", payload: { field: "hours", body: "Open till 1am" } };

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.ADMIN_TOKEN = "test-admin-secret";
  auth.identity = null;
  __resetOperatorProposals();
  __resetOperatorFacts();
  __resetVenueOperators();
  __resetPintDrops();
});

afterEach(() => vi.restoreAllMocks());

describe("POST /api/operator-proposals (create)", () => {
  it("401s an anonymous caller", async () => {
    expect((await POST(req(correction))).status).toBe(401);
  });

  it("403s a signed-in caller who is NOT a verified operator", async () => {
    auth.identity = { id: "acct-1", email: null };
    const res = await POST(req(correction));
    expect(res.status).toBe(403);
    const data = (await res.json()) as { code: string; error: string };
    expect(data.code).toBe("NOT_VERIFIED_OPERATOR");
    expect(data.error).toBe(
      "Only an approved operator of this venue can propose an update.",
    );
    // Nothing was written.
    expect(await memoryOperatorProposalStore.listForReview("pending")).toHaveLength(0);
  });

  it("400s an incomplete payload for the type", async () => {
    auth.identity = { id: "acct-1", email: null };
    await verifyOperator("acct-1", "v1");
    // correction requires field + body; omit body.
    const res = await POST(req({ venueId: "v1", type: "correction", payload: { field: "hours" } }));
    expect(res.status).toBe(400);
  });

  it("a verified operator of ONE venue cannot propose for ANOTHER", async () => {
    auth.identity = { id: "acct-1", email: null };
    await verifyOperator("acct-1", "v1");
    const res = await POST(req({ venueId: "v2", type: "response", payload: { body: "hello" } }));
    expect(res.status).toBe(403);
  });
});

describe("POST /api/operator-proposals (moderator accept/decline)", () => {
  it("403s accept without the admin token", async () => {
    expect((await POST(req({ action: "accept", id: "x" }))).status).toBe(403);
  });

  it("accepts a proposal and materialises an operator FactSource", async () => {
    auth.identity = { id: "acct-1", email: null };
    await verifyOperator("acct-1", "v1");
    const created = await POST(req(correction));
    const { proposal } = (await created.json()) as { proposal: { id: string } };

    const res = await POST(withAdmin(req({ action: "accept", id: proposal.id })));
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      materialized: { authority: string; value: string; reviewed: boolean };
    };
    expect(data.ok).toBe(true);
    // The bridge: authority `operator` (rank 0), the corrected value, reviewed.
    expect(data.materialized.authority).toBe("operator");
    expect(data.materialized.value).toBe("Open till 1am");
    expect(data.materialized.reviewed).toBe(true);
    // Now in the venue's accepted set, out of pending.
    expect(await memoryOperatorProposalStore.listAcceptedForVenue("v1")).toHaveLength(1);
    expect(await memoryOperatorProposalStore.listForReview("pending")).toHaveLength(0);
  });

  it("lets a decline undo an accept, but refuses a stale accept or a second decline", async () => {
    auth.identity = { id: "acct-1", email: null };
    await verifyOperator("acct-1", "v1");
    const created = await POST(req(correction));
    const { proposal } = (await created.json()) as { proposal: { id: string } };
    expect((await POST(withAdmin(req({ action: "accept", id: proposal.id })))).status).toBe(200);
    // A second accept from a stale tab must not withdraw the published fact.
    expect((await POST(withAdmin(req({ action: "accept", id: proposal.id })))).status).toBe(409);
    expect(await memoryOperatorProposalStore.listAcceptedForVenue("v1")).toHaveLength(1);
    expect((await memoryOperatorFactsStore.listPublishedForVenue("v1")).facts).toMatchObject([
      { proposalId: proposal.id, body: "Open till 1am" },
    ]);
    // The moderator's undo still works.
    expect((await POST(withAdmin(req({ action: "decline", id: proposal.id })))).status).toBe(200);
    expect(await memoryOperatorProposalStore.listAcceptedForVenue("v1")).toHaveLength(0);
    expect((await memoryOperatorFactsStore.listPublishedForVenue("v1")).facts).toEqual([]);
    // A stale tab cannot accept the declined proposal back, or decline it twice.
    expect((await POST(withAdmin(req({ action: "accept", id: proposal.id })))).status).toBe(409);
    expect((await POST(withAdmin(req({ action: "decline", id: proposal.id })))).status).toBe(409);
    expect(await memoryOperatorProposalStore.listAcceptedForVenue("v1")).toHaveLength(0);
  });

  it.each(["conflict", "failed read", "failure before winner", "failure after winner"])(
    "preserves the winning publication with an overlapping %s",
    async (outcome) => {
      const proposal = await memoryOperatorProposalStore.create({
        ...correction, type: "correction", accountId: "acct-1",
      });
      const decide = memoryOperatorProposalStore.decide;
      let entered!: () => void;
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => { entered = resolve; });
      const winnerDone = new Promise<void>((resolve) => { release = resolve; });
      vi.spyOn(memoryOperatorProposalStore, "decide").mockImplementationOnce(async (...args) => {
        entered();
        if (outcome === "failure before winner") throw new Error("write failed");
        await winnerDone;
        if (outcome === "failure after winner") throw new Error("write failed");
        return decide(...args);
      });
      const loser = POST(withAdmin(req({ action: "accept", id: proposal.id })));
      await waiting;
      const winner = await POST(withAdmin(req({ action: "accept", id: proposal.id })));
      if (outcome === "failed read") {
        vi.spyOn(memoryOperatorProposalStore, "listForReview").mockResolvedValue([]);
      }
      release();
      expect(winner.status).toBe(200);
      expect((await loser).status).toBe(outcome.startsWith("failure") ? 503 : 409);
      expect(await memoryOperatorProposalStore.listAcceptedForVenue("v1")).toHaveLength(1);
      expect((await memoryOperatorFactsStore.listPublishedForVenue("v1")).facts).toMatchObject([
        { proposalId: proposal.id, body: "Open till 1am" },
      ]);
    },
  );
});

describe("GET /api/operator-proposals", () => {
  it("403s the review queue without the admin token", async () => {
    expect((await GET(get("?status=pending"))).status).toBe(403);
  });

  it("publishes a verified pub's own dated deal at once, holds everything else, and lets a moderator take the deal down", async () => {
    await verifyOperator("op", "v1");
    auth.identity = { id: "op", email: null };
    const onDate = londonDayKey(Date.now());
    const send = async (body: object) => (await (await POST(req({ venueId: "v1", ...body }))).json()).proposal;
    const shown = async () => (await memoryOperatorFactsStore.listPublishedForVenue("v1")).facts.map((fact) => fact.proposalId);
    const deal = await send({ type: "offer", payload: { title: "£4 pints of bitter", body: "5pm to 7pm", onDate, oneDay: true } });
    const tomorrow = londonDayKey(Date.now() + 86_400_000);
    const held = [
      await send({ opening: { space: "table", seats: "4", onDate: tomorrow, time: "19:00" } }),
      await send({ opening: { space: "room", seats: "8", fee: "20", onDate: tomorrow, time: "19:00" } }),
      await send({ type: "offer", payload: { title: "2 for 1 cocktails", body: "Every Friday" } }),
      await send({ type: "event", payload: { title: "Quiz night", startsAt: "8pm", onDate } }),
      await send({ type: "correction", payload: { field: "Guinness, pint", body: "£4.00" } }),
      await send({ type: "response", payload: { body: "Thanks for coming in." } }),
    ];
    expect(deal.status).toBe("accepted");
    expect((await POST(req({ venueId: "v1", type: "offer", payload: {
      title: "Last week", body: "Already over", onDate: londonDayKey(Date.now() - 7 * 86_400_000),
    } }))).status).toBe(400);
    for (const proposal of held) expect(proposal.status).toBe("pending");
    expect(await shown()).toEqual([deal.id]);

    const queue = await (await GET(withAdmin(get("?status=pending")))).json();
    expect(queue.proposals.map((proposal: { id: string }) => proposal.id).sort()).toEqual([deal, ...held].map((proposal) => proposal.id).sort());
    expect((await POST(withAdmin(req({ action: "decline", id: deal.id, note: "  " })))).status).toBe(400);
    expect(await shown()).toEqual([deal.id]);
    expect((await POST(withAdmin(req({ action: "decline", id: deal.id, note: "Not a real deal" })))).status).toBe(200);
    expect(await shown()).toEqual([]);
    const after = await (await GET(withAdmin(get("?status=pending")))).json();
    expect(after.proposals).toHaveLength(held.length);
  });
});
