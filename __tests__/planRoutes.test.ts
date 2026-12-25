import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PushProvider } from "@/lib/pushProvider";

vi.mock("@/lib/planStore", async (original) => (await import("./helpers/planSeatAccount")).seatsActForTheirHolder(await original<typeof import("@/lib/planStore")>()));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/planInviteRsvpAccount.server", async (original) => (await import("./helpers/inviteRsvpAccount")).signedInPlanSaves(await original<typeof import("@/lib/planInviteRsvpAccount.server")>()));

const planEffects = vi.hoisted(() => ({
  after: vi.fn<(task: Promise<unknown> | (() => Promise<unknown>)) => void>(),
  send: vi.fn<PushProvider["send"]>(async (tokens) => tokens.map((token) => ({ token, status: "sent" }))),
  deferPlanEditNotice: vi.fn(),
}));
vi.mock("next/server", async (original) => ({ ...await original<typeof import("next/server")>(), after: planEffects.after }));
vi.mock("@/lib/pushProvider", async (original) => ({
  ...await original<typeof import("@/lib/pushProvider")>(),
  selectPushProvider: () => ({ send: planEffects.send }),
}));
vi.mock("@/lib/planCrewAlerts.server", () => ({ deferPlanEditNotice: planEffects.deferPlanEditNotice }));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

vi.mock("@/lib/authServer", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/authServer")>(),
  verifyCallerAuth: async (request: Request) => (await import("./helpers/inviteRsvpAccount")).testAccountVerification(request),
  callerUserId: async (request: Request) => {
    const token = request.headers.get("authorization");
    if (token === "Bearer fixture-owner") return "fixture-owner";
    if (token === "Bearer fixture-visitor") return "fixture-visitor";
    return null;
  },
}));

import { GET as LIST, POST as CREATE } from "@/app/api/plans/route";
import { GET, PATCH } from "@/app/api/plans/[id]/route";
import { POST as ACTION } from "@/app/api/plans/[id]/actions/route";
import { POST as JOIN } from "@/app/api/plans/[id]/join/route";
import { POST as PRESENCE } from "@/app/api/plans/[id]/presence/route";
import { POST as CREATE_INVITE } from "@/app/api/plans/[id]/invites/route";
import { POST as VOTE } from "@/app/api/invite/[token]/vote/route";
import { POST as CONFIRM_SHORTLIST } from "@/app/api/plans/[id]/shortlist/route";
import { __resetPlanCollaboration } from "@/lib/planCollaborationStore";
import { PLAN_MEMBER_SESSION_MAX_AGE_SECONDS } from "@/lib/planMemberCapability";
import { __resetMemoryPlans } from "@/lib/planStore";
import { memoryPlans } from "@/lib/planMemory.server";
import { __resetPintDrops } from "@/lib/pintDrops";
import type { PlanState } from "@/lib/plan";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import { __resetMemoryPushTokens } from "@/lib/pushTokenStore";
import { clearSocialMemoryBlocks } from "@/lib/socialBlockMemory";
import { accountWithHandle, signedInAs } from "./helpers/inviteRsvpAccount";

const URL = "http://localhost/api/plans";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function createPlan(authorization?: string) {
  const response = await CREATE(new Request(URL, {
    method: "POST",
    headers: {
      "idempotency-key": `plan-routes-${crypto.randomUUID()}`,
      ...(authorization ? { authorization, ...signedInAs(authorization.replace(/^Bearer /, "")) } : {}),
    },
    body: JSON.stringify({
      title: "Friday near Bank",
      startTime: "2026-07-11T17:30:00.000Z",
      creatorName: "Karan",
      stops: [
        { venueId: "venue-xjf3n0", venueName: "Fabricated client name" },
        { venueId: "venue-16pnwmm", venueName: "Another fabricated name" },
      ],
    }),
  }));
  const body = await response.json() as {
    plan: PlanState;
    memberToken: string;
    role: string;
  };
  return { response, body };
}

beforeEach(() => {
  __resetPintDrops();
  __resetMemoryPlans();
  __resetPlanCollaboration();
  __resetMemoryProfiles();
  __resetMemoryPushTokens();
  clearSocialMemoryBlocks();
  planEffects.after.mockClear();
  planEffects.send.mockClear();
  planEffects.deferPlanEditNotice.mockClear();
});

describe("Plan public HTTP contract", () => {
  const LISTED_ROUTE = {
    stopCount: 2,
    stops: ["Arnos Arms", "Prospect of Whitby"].map((name) => ({ name, point: [expect.any(Number), expect.any(Number)], photo: null })),
  };

  it("lists a saved Plan only for the account that hosted it", async () => {
    const { response, body } = await createPlan("Bearer fixture-owner");
    expect(response.status).toBe(201);
    const otherPlan = (await createPlan("Bearer fixture-visitor")).body.plan.plan;

    const owner = await LIST(new Request(URL, { headers: { authorization: "Bearer fixture-owner" } }));
    expect(owner.headers.get("cache-control")).toContain("no-store");
    expect(await owner.json()).toEqual({
      plans: [{ id: body.plan.plan.id, title: "Friday near Bank", startTime: body.plan.plan.startTime, ...LISTED_ROUTE }],
      total: 1,
    });

    const visitor = await LIST(new Request(`${URL}?owner=fixture-owner`, {
      headers: { authorization: "Bearer fixture-visitor" },
    }));
    expect(await visitor.json()).toEqual({
      plans: [{ id: otherPlan.id, title: otherPlan.title, startTime: otherPlan.startTime, ...LISTED_ROUTE }],
      total: 1,
    });
    expect((await LIST(new Request(`${URL}?owner=fixture-owner`))).status).toBe(401);
  });

  it("lists a crawl the account joined next to one it hosted, newest first", async () => {
    const hosted = await createPlan("Bearer fixture-owner");
    expect(hosted.response.status).toBe(201);
    const joined = await createPlan("Bearer fixture-visitor");
    expect(joined.response.status).toBe(201);
    const memberGet = await GET(
      new Request(`${URL}/${joined.body.plan.plan.id}`, {
        headers: { authorization: `Bearer ${joined.body.memberToken}` },
      }),
      ctx(joined.body.plan.plan.id),
    );
    const projection = await memberGet.json() as { inviteToken?: string };
    await memoryProfileStore.createOwned("rowan", "fixture-owner");
    const joinedIn = await JOIN(new Request(`${URL}/${joined.body.plan.plan.id}/join`, {
      method: "POST",
      headers: {
        authorization: "Bearer fixture-owner",
        "idempotency-key": "plan-routes-owner-joins",
        ...signedInAs("fixture-owner"),
      },
      body: JSON.stringify({ name: "Karan", inviteToken: projection.inviteToken }),
    }), ctx(joined.body.plan.plan.id));
    expect(joinedIn.status).toBe(200);

    const owner = await LIST(new Request(`${URL}?offset=0`, {
      headers: { authorization: "Bearer fixture-owner" },
    }));
    expect(await owner.json()).toEqual({
      plans: [
        { id: joined.body.plan.plan.id, title: "Friday near Bank", startTime: joined.body.plan.plan.startTime, ...LISTED_ROUTE },
        { id: hosted.body.plan.plan.id, title: "Friday near Bank", startTime: hosted.body.plan.plan.startTime, ...LISTED_ROUTE },
      ],
      total: 2,
    });
    const visitor = await LIST(new Request(URL, { headers: { authorization: "Bearer fixture-visitor" } }));
    expect(await visitor.json()).toEqual({
      plans: [{ id: joined.body.plan.plan.id, title: "Friday near Bank", startTime: joined.body.plan.plan.startTime, ...LISTED_ROUTE }],
      total: 1,
    });
  });

  it("limits shortlist confirmation to 30 requests per IP before organiser lookup", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    const confirm = (ip = "203.0.113.80") => CONFIRM_SHORTLIST(new Request(`${URL}/${id}/shortlist`, {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body: JSON.stringify({ venueId: "venue-xjf3n0", startTime: "2026-07-11T17:30:00.000Z" }),
    }), ctx(id));

    for (let attempt = 1; attempt <= 30; attempt++) {
      expect((await confirm()).status).toBe(403);
    }
    const refused = await confirm();
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: "RATE_LIMITED", retryable: true });
    expect((await confirm("203.0.113.81")).status).toBe(403);
  });

  it("limits public shortlist votes by IP before invite lookup", async () => {
    const vote = (attempt: number, ip = "203.0.113.80") => {
      const token = attempt.toString(16).padStart(32, "0");
      return VOTE(new Request(`http://localhost/api/invite/${token}/vote`, {
        method: "POST",
        headers: { "x-forwarded-for": ip, "x-invite-voter": `guest-device-${attempt.toString().padStart(4, "0")}` },
        body: JSON.stringify({ venueId: "venue-xjf3n0" }),
      }), { params: Promise.resolve({ token }) });
    };

    for (let attempt = 1; attempt <= 30; attempt++) {
      expect((await vote(attempt)).status).toBe(404);
    }
    const refused = await vote(31);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: "RATE_LIMITED", retryable: true });
    expect((await vote(32, "203.0.113.81")).status).toBe(404);
  });

  it("saves published crawl details through the existing update contract and keeps its invite token", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    const headers = { authorization: `Bearer ${body.memberToken}` };
    const beforeResponse = await GET(new Request(`${URL}/${id}`, { headers }), ctx(id));
    const before = await beforeResponse.json() as PlanState & { inviteToken: string };

    const response = await PATCH(new Request(`${URL}/${id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        expectedRouteRevision: 1,
        planDetails: {
          title: "Friday by the river",
          startTime: "2026-12-11T19:00:00.000Z",
          note: "Meet by the front door",
          drinkCategory: "beer",
        },
      }),
    }), ctx(id));

    expect(response.status).toBe(200);
    const after = await response.json() as PlanState;
    expect(after.plan).toMatchObject({
      title: "Friday by the river",
      startTime: "2026-12-11T19:00:00.000Z",
      note: "Meet by the front door",
      drinkCategory: "beer",
    });
    expect(after.plan.routeRevision).toBe(1);
    expect(planEffects.deferPlanEditNotice).toHaveBeenCalledWith(id);
    const afterRead = await GET(new Request(`${URL}/${id}`, { headers }), ctx(id));
    expect((await afterRead.json()).inviteToken).toBe(before.inviteToken);
  });

  it("does not send a start notice for equivalent timestamp formats", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    const stored = memoryPlans.get(id);
    expect(stored).toBeDefined();
    if (!stored) return;
    stored.plan.startTime = "2026-12-11T19:00:00+00:00";

    const response = await PATCH(new Request(`${URL}/${id}`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${body.memberToken}` },
      body: JSON.stringify({
        expectedRouteRevision: 1,
        planDetails: { title: "Friday by the river", startTime: "2026-12-11T19:00:00.000Z" },
      }),
    }), ctx(id));

    expect(response.status).toBe(200);
    expect(planEffects.deferPlanEditNotice).not.toHaveBeenCalled();
  });

  it("refuses crawl details from a stale route revision", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    const headers = { authorization: `Bearer ${body.memberToken}` };
    const route = [...body.plan.stops].reverse();
    const changed = await PATCH(new Request(`${URL}/${id}`, {
      method: "PATCH", headers,
      body: JSON.stringify({ expectedRouteRevision: 1, stops: route }),
    }), ctx(id));
    expect(changed.status).toBe(200);

    const stale = await PATCH(new Request(`${URL}/${id}`, {
      method: "PATCH", headers,
      body: JSON.stringify({
        expectedRouteRevision: 1,
        planDetails: { title: "Stale edit", startTime: "2026-12-11T19:00:00.000Z", note: null, drinkCategory: null },
      }),
    }), ctx(id));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "PLAN_ROUTE_CONFLICT" });
  });

  it("rejects a draft that visits both identities of the same merged pub", async () => {
    const response = await CREATE(new Request(URL, {
      method: "POST", headers: { "idempotency-key": "duplicate-horniman-draft" },
      body: JSON.stringify({ creatorName: "Host", startTime: "2026-11-19T19:00:00.000Z",
        stops: [{ venueId: "venue-aihlwx" }, { venueId: "venue-7qifhm" }] }),
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "PLAN_CREATE_INVALID" });
  });

  it("creates an ordered Plan with a start time", async () => {
    const { response, body } = await createPlan();
    expect(response.status).toBe(201);
    expect(body.plan.plan.startTime).toBe("2026-07-11T17:30:00.000Z");
    expect(body.plan.stops.map((stop) => stop.position)).toEqual([0, 1]);
    expect(body.plan.stops.map((stop) => stop.venueId)).toEqual([
      "venue-xjf3n0",
      "venue-16pnwmm",
    ]);
    expect(body.plan.stops.map((stop) => stop.venueName)).not.toContain("Fabricated client name");
    expect(body.memberToken).toMatch(/^[a-f0-9]{64}$/);
    expect(body.role).toBe("host");
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain(`Path=/api/plans/${body.plan.plan.id}`);
    // A session cookie dies with a native WebView's process, so a cold start
    // on the plan's own link showed its host the invitee teaser (#1540).
    expect(response.headers.get("set-cookie")).toContain(
      `Max-Age=${PLAN_MEMBER_SESSION_MAX_AGE_SECONDS}`,
    );
  });

  it("rejects venue ids that are not in the server-owned Venue Dataset", async () => {
    const response = await CREATE(new Request(URL, {
      method: "POST",
      headers: { "idempotency-key": "plan-routes-invalid-venue" },
      body: JSON.stringify({
        startTime: "2026-07-11T17:30:00.000Z",
        creatorName: "Karan",
        stops: [{ venueId: "invented-pub", venueName: "Definitely Real Arms" }],
      }),
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Choose listed venues.",
      code: "PLAN_VENUES_INVALID",
      retryable: false,
    });
  });

  it("returns a privacy-safe preview to a link viewer with no member capability (§4.10)", async () => {
    const { body } = await createPlan();
    const response = await GET(new Request(`${URL}/${body.plan.plan.id}`), ctx(body.plan.plan.id));
    expect(response.status).toBe(200);
    const preview = await response.json() as Record<string, unknown>;
    // No account, no capability: only the redacted preview — never the Route.
    expect(preview.visibility).toBe("preview");
    expect(preview.hostDisplayName).toBe("@test_host");
    expect(preview.stopCount).toBe(2);
    expect(preview.stops).toBeUndefined();
    expect(preview.crew).toBeUndefined();
    // The user-entered title never reaches an uninvited viewer.
    expect(JSON.stringify(preview)).not.toContain("Friday near Bank");
  });

  it("rejects join without an invite token", async () => {
    const { body } = await createPlan();
    const response = await JOIN(new Request(`${URL}/${body.plan.plan.id}/join`, {
      method: "POST",
      headers: { "idempotency-key": "plan-routes-open-join" },
      body: JSON.stringify({ name: "Luna" }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "PLAN_INVITE_REQUIRED" });
  });

  it("joins with the classic multi-use plan invite token from WhatsApp share", async () => {
    const account = await accountWithHandle("priya");
    const { response: created, body } = await createPlan();
    expect(created.status).toBe(201);
    const memberGet = await GET(
      new Request(`${URL}/${body.plan.plan.id}`, {
        headers: { authorization: `Bearer ${body.memberToken}` },
      }),
      ctx(body.plan.plan.id),
    );
    expect(memberGet.status).toBe(200);
    const projection = await memberGet.json() as { inviteToken?: string | null };
    expect(projection.inviteToken).toMatch(/^[0-9a-f]{32}$/);
    const classicToken = projection.inviteToken as string;

    const joined = await JOIN(new Request(`${URL}/${body.plan.plan.id}/join`, {
      method: "POST",
      headers: { "idempotency-key": "plan-routes-classic-join", ...account },
      body: JSON.stringify({ name: "Priya", inviteToken: classicToken }),
    }), ctx(body.plan.plan.id));
    expect(joined.status).toBe(200);
    const guest = await joined.json() as {
      plan: PlanState;
      memberToken: string;
      role: string;
      collaborationAuthorized: boolean;
    };
    expect(guest.plan.crew.map((member) => member.name)).toEqual(["@test_host", "@priya"]);
    expect(guest.memberToken).toMatch(/^[a-f0-9]{64}$/);
    expect(guest.role).toBe("guest");
    // One guest capability (launch review 3.5): the host's link is the door,
    // and it brings the crawl-mode check-in with it.
    expect(guest.collaborationAuthorized).toBe(true);
    const presence = await PRESENCE(new Request(URL + "/" + body.plan.plan.id + "/presence", {
      method: "POST", body: JSON.stringify({ memberToken: guest.memberToken, status: "on_the_way" }),
    }), ctx(body.plan.plan.id));
    expect(presence.status).toBe(200);
    const arrived = await ACTION(new Request(URL + "/" + body.plan.plan.id + "/actions", {
      method: "POST", headers: { "idempotency-key": "classic-guest-arrived" },
      body: JSON.stringify({ memberToken: guest.memberToken, type: "arrived", stopPosition: 0 }),
    }), ctx(body.plan.plan.id));
    expect(arrived.status).toBe(201);

    const wrongPlan = await createPlan();
    const cross = await JOIN(new Request(`${URL}/${wrongPlan.body.plan.plan.id}/join`, {
      method: "POST",
      headers: { "idempotency-key": "plan-routes-classic-cross", ...account },
      body: JSON.stringify({ name: "Mallory", inviteToken: classicToken }),
    }), ctx(wrongPlan.body.plan.plan.id));
    expect(cross.status).toBe(403);
    expect(await cross.json()).toMatchObject({ code: "PLAN_INVITE_INVALID" });
  });

  it("joins with a host invite and returns a private presence token", async () => {
    const account = await accountWithHandle("luna");
    const startTime = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const created = await CREATE(new Request(URL, {
      method: "POST",
      headers: { "idempotency-key": `plan-routes-invite-join-${crypto.randomUUID()}` },
      body: JSON.stringify({
        title: "Friday near Bank",
        startTime,
        creatorName: "Karan",
        stops: [
          { venueId: "venue-xjf3n0" },
          { venueId: "venue-16pnwmm" },
        ],
      }),
    }));
    const body = await created.json() as {
      plan: PlanState;
      memberToken: string;
      role: string;
    };
    expect(created.status).toBe(201);
    const inviteResponse = await CREATE_INVITE(new Request(`${URL}/${body.plan.plan.id}/invites`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${body.memberToken}`,
        "idempotency-key": "plan-routes-guest-invite",
      },
      body: JSON.stringify({ expiresInMinutes: 30 }),
    }), ctx(body.plan.plan.id));
    expect(inviteResponse.status).toBe(201);
    const invite = await inviteResponse.json() as { token?: string };
    expect(invite.token).toMatch(/^[0-9a-f]{64}$/);
    const response = await JOIN(new Request(`${URL}/${body.plan.plan.id}/join`, {
      method: "POST",
      headers: { "idempotency-key": "plan-routes-guest-join", ...account },
      body: JSON.stringify({ name: "Luna", inviteToken: invite.token }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(200);
    const joined = await response.json() as { plan: PlanState; memberToken: string; role: string };
    expect(joined.plan.crew.map((member) => member.name)).toEqual(["@test_host", "@luna"]);
    expect(joined.memberToken).toMatch(/^[a-f0-9]{64}$/);
    expect(joined.role).toBe("guest");
    expect(JSON.stringify(joined.plan)).not.toContain(joined.memberToken);
  });

  it("keeps the real presence rate limit ahead of a missing-authority refusal", async () => {
    vi.stubEnv("PUBMAX_E2E_RATE_LIMIT_MAX", "8");
    try {
      const { body } = await createPlan();
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const response = await PRESENCE(new Request(`${URL}/${body.plan.plan.id}/presence`, {
          method: "POST",
          headers: { authorization: `Bearer ${body.memberToken}` },
          body: JSON.stringify({ status: "here" }),
        }), ctx(body.plan.plan.id));
        expect(response.status).toBe(200);
        await response.json();
      }
      const refused = await PRESENCE(new Request(`${URL}/${body.plan.plan.id}/presence`, {
        method: "POST", body: JSON.stringify({ status: "on_the_way" }),
      }), ctx(body.plan.plan.id));
      expect(refused.status).toBe(429);
      expect(await refused.json()).toEqual({
        error: "Too many updates, slow down.", code: "PLAN_PRESENCE_RATE_LIMITED", retryable: true,
      });
      const read = await GET(new Request(`${URL}/${body.plan.plan.id}`, {
        headers: { authorization: `Bearer ${body.memberToken}` },
      }), ctx(body.plan.plan.id));
      expect(read.status).toBe(200);
      expect(await read.json()).toMatchObject({ crew: [{ name: "@test_host", status: "here" }] });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("replaces a creator-authorized route with exactly three canonical Venue Dataset stops", async () => {
    const { body } = await createPlan();
    const response = await PATCH(new Request(`${URL}/${body.plan.plan.id}`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${body.memberToken}` },
      body: JSON.stringify({
        expectedRouteRevision: 1,
        stops: [
          { venueId: "venue-1f5ygjb", venueName: "Client supplied name is ignored" },
          { venueId: "venue-xjf3n0", venueName: "Also ignored" },
          { venueId: "venue-vv68ja", venueName: "Ignored too" },
        ],
        context: { nightArea: "clapham", daypart: "evening", partyType: "friends", groupSize: 3, budget: "value" },
      }),
    }), ctx(body.plan.plan.id));

    expect(response.status).toBe(200);
    const state = await response.json() as PlanState;
    expect(state.plan.routeRevision).toBe(2);
    expect(state.stops).toEqual([
      { venueId: "venue-1f5ygjb", venueName: "The Bohemia", position: 0, listedPint: expect.objectContaining({ pence: expect.any(Number) }) },
      { venueId: "venue-xjf3n0", venueName: "Arnos Arms", position: 1, listedPint: expect.objectContaining({ pence: expect.any(Number) }) },
      { venueId: "venue-vv68ja", venueName: "Catcher in the Rye", position: 2, listedPint: expect.objectContaining({ pence: expect.any(Number) }) },
    ]);
    expect(state.context).toMatchObject({ nightArea: "clapham", daypart: "evening" });
    expect(JSON.stringify(state)).not.toContain(body.memberToken);
  });
});
