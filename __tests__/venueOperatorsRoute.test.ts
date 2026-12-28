import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// POST/GET /api/venue-operators/claim — the account boundary on create, the
// per-account rate limit, the moderator verify/reject/revoke gate, and the own-
// state read. Supabase is pinned unconfigured so the in-memory limiter + memory
// store back the route (house pattern for keyless-shaped write-route tests).
// callerAuthIdentity is mocked so we can drive signed-in / signed-out at will.

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});

const auth = vi.hoisted(() => ({ identity: null as { id: string; email: string | null } | null }));
vi.mock("@/lib/authServer", () => ({
  callerAuthIdentity: () => Promise.resolve(auth.identity),
}));

import { GET, POST } from "@/app/api/venue-operators/claim/route";
import { __resetVenueOperators, memoryVenueOperatorStore } from "@/lib/venueOperatorsStore";
import { __resetPintDrops } from "@/lib/pintDrops";

function req(body: unknown, ip = "203.0.113.5"): Request {
  return new Request("http://localhost/api/venue-operators/claim", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
function get(qs: string): Request {
  return new Request(`http://localhost/api/venue-operators/claim${qs}`, { method: "GET" });
}
function withAdmin(r: Request): Request {
  r.headers.set("x-admin-token", "test-admin-secret");
  return r;
}

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.ADMIN_TOKEN = "test-admin-secret";
  auth.identity = null;
  __resetVenueOperators();
  __resetPintDrops();
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("POST /api/venue-operators/claim (create)", () => {
  it("401s an anonymous caller", async () => {
    const res = await POST(req({ venueId: "v1", evidenceKind: "email-domain", evidenceNote: "me@pub" }));
    expect(res.status).toBe(401);
  });

  it("creates a pending claim for a signed-in caller (201)", async () => {
    auth.identity = { id: "acct-1", email: "landlord@thepub.co.uk" };
    const res = await POST(req({ venueId: "v1", evidenceKind: "email-domain", evidenceNote: "on the domain" }));
    expect(res.status).toBe(201);
    const data = (await res.json()) as { claim: { verificationState: string } };
    expect(data.claim.verificationState).toBe("pending");
    expect(await memoryVenueOperatorStore.isVerifiedOperator("acct-1", "v1")).toBe(false);
  });

  it("429s once the per-account budget is exceeded", async () => {
    auth.identity = { id: "acct-1", email: null };
    let last: Response | null = null;
    for (let i = 0; i < 11; i += 1) {
      last = await POST(req({ venueId: `v${i}`, evidenceKind: "phone", evidenceNote: "ring the bar" }));
    }
    expect(last?.status).toBe(429);
  });
});

describe("POST /api/venue-operators/claim (moderator verify/reject/revoke)", () => {
  it("403s a verify without the admin token", async () => {
    const res = await POST(req({ action: "verify", id: "whatever" }));
    expect(res.status).toBe(403);
  });

  it("verifies a pending claim with the admin token", async () => {
    auth.identity = { id: "acct-1", email: null };
    const created = await POST(req({ venueId: "v1", evidenceKind: "document", evidenceNote: "licence" }));
    const { claim } = (await created.json()) as { claim: { id: string; createdAt: string } };
    const res = await POST(withAdmin(req({ action: "verify", id: claim.id, createdAt: claim.createdAt })));
    expect(res.status).toBe(200);
    expect(await memoryVenueOperatorStore.isVerifiedOperator("acct-1", "v1")).toBe(true);
  });
});

describe("GET /api/venue-operators/claim", () => {
  it("401s the own-state read when anonymous", async () => {
    expect((await GET(get("?venueId=v1"))).status).toBe(401);
  });

  it("403s the moderator review queue without the admin token", async () => {
    expect((await GET(get("?state=pending"))).status).toBe(403);
  });

  it("serves the review queue with the admin token", async () => {
    auth.identity = { id: "acct-1", email: null };
    await POST(req({ venueId: "v1", evidenceKind: "phone", evidenceNote: "bar phone" }));
    const res = await GET(withAdmin(get("?state=pending")));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { claims: unknown[] };
    expect(data.claims).toHaveLength(1);
  });
});

describe("business account review", () => {
  const adminId = "00000000-0000-4000-8000-0000000000a1";
  const fields = { accountId: "applicant", venueId: "venue-1etf22r", evidenceKind: "phone" as const, evidenceNote: "Ring the bar" };

  it("limits reads and all three decisions to a configured, verified account", async () => {
    const claim = await memoryVenueOperatorStore.claim(fields);
    for (const [setting, caller] of [
      [undefined, adminId], ["karan", "karan"], [adminId, null], [adminId, "applicant"],
    ] as const) {
      vi.stubEnv("BUSINESS_ADMIN_ACCOUNT_ID", setting);
      auth.identity = caller ? { id: caller, email: "karan@example.test" } : null;
      expect((await GET(get(`?state=pending&accountId=${adminId}`))).status).toBe(403);
      for (const action of ["verify", "reject", "revoke"]) {
        expect((await POST(req({ ...claim, action, accountId: adminId }))).status).toBe(403);
      }
    }
  });

  it("never approves its own claim or borrows a moderator session for a bearer", async () => {
    vi.stubEnv("BUSINESS_ADMIN_ACCOUNT_ID", adminId);
    const own = await memoryVenueOperatorStore.claim({ ...fields, accountId: adminId });
    auth.identity = { id: adminId, email: null };
    const approve = withAdmin(req({ action: "verify", id: own.id, createdAt: own.createdAt }));
    approve.headers.set("authorization", "Bearer account-session");
    expect((await POST(approve)).status).toBe(409);
    expect(await memoryVenueOperatorStore.isVerifiedOperator(adminId, fields.venueId)).toBe(false);
    auth.identity = null;
    const read = withAdmin(get("?state=pending"));
    read.headers.set("authorization", "Bearer expired");
    expect((await GET(read)).status).toBe(403);
    vi.stubEnv("ADMIN_TOKEN", undefined);
    expect((await GET(get("?state=pending"))).status).toBe(403);
  });

  it("checks the evidence version and current state on each decision", async () => {
    vi.stubEnv("BUSINESS_ADMIN_ACCOUNT_ID", adminId);
    auth.identity = { id: adminId, email: null };
    const first = await memoryVenueOperatorStore.claim(fields, 1000);
    const current = await memoryVenueOperatorStore.claim({ ...fields, evidenceNote: "New evidence" }, 2000);
    const decide = (action: string, createdAt = current.createdAt) => POST(req({ action, id: first.id, createdAt }));
    const queue = async (state: string) => {
      const res = await GET(get(`?state=${state}`));
      expect(res.status).toBe(200);
      const { claims } = await res.json();
      expect(claims).toHaveLength(1);
      expect(claims[0]).toMatchObject({ id: first.id, verificationState: state, venueName: "Lotus Bar" });
      expect(claims[0]).not.toHaveProperty("accountId");
    };
    await queue("pending");
    expect((await decide("verify", first.createdAt)).status).toBe(409);
    expect((await decide("revoke")).status).toBe(409);
    expect((await decide("verify")).status).toBe(200);
    await queue("verified");
    expect((await decide("reject")).status).toBe(409);
    expect((await decide("revoke")).status).toBe(200);
    await queue("revoked");
    const again = await memoryVenueOperatorStore.claim(fields, 3000);
    expect((await decide("reject", again.createdAt)).status).toBe(200);
    await queue("rejected");
  });
});
