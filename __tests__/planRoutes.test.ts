import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PushProvider } from "@/lib/pushProvider";

vi.mock("server-only", () => ({}));

const planEffects = vi.hoisted(() => ({
  after: vi.fn<(task: Promise<unknown> | (() => Promise<unknown>)) => void>(),
  send: vi.fn<PushProvider["send"]>(async (tokens) => tokens.map((token) => ({ token, status: "sent" }))),
}));
vi.mock("next/server", async (original) => ({ ...await original<typeof import("next/server")>(), after: planEffects.after }));
vi.mock("@/lib/pushProvider", async (original) => ({
  ...await original<typeof import("@/lib/pushProvider")>(),
  selectPushProvider: () => ({ send: planEffects.send }),
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

vi.mock("@/lib/authServer", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/authServer")>(),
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
import { GET as SESSION, POST as EXCHANGE_SESSION } from "@/app/api/plans/[id]/session/route";
import { POST as VOTE } from "@/app/api/invite/[token]/vote/route";
import { POST as CONFIRM_SHORTLIST } from "@/app/api/plans/[id]/shortlist/route";
import { __resetPlanCollaboration } from "@/lib/planCollaborationStore";
import { deferPlanEditNotice } from "@/lib/planCrewAlerts.server";
import { PLAN_MEMBER_SESSION_MAX_AGE_SECONDS } from "@/lib/planMemberCapability";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
import { __resetMemoryPlans, __setMemoryPlanOwnerUserId, memoryPlanStore } from "@/lib/planStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import type { PlanState } from "@/lib/plan";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile } from "@/lib/profileStore";
import { __resetMemoryPushTokens, memoryPushTokenStore } from "@/lib/pushTokenStore";
import { clearSocialMemoryBlocks, setSocialMemoryBlock, setSocialMemoryMute } from "@/lib/socialBlockMemory";
import { parsePlanDraft } from "@/lib/planDraft";

const URL = "http://localhost/api/plans";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function createPlan(authorization?: string) {
  const response = await CREATE(new Request(URL, {
    method: "POST",
    headers: { "idempotency-key": `plan-routes-${crypto.randomUUID()}`, ...(authorization ? { authorization } : {}) },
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

async function finishPlanAlerts(): Promise<void> {
  const effects = planEffects.after.mock.calls.splice(0);
  for (const [task] of effects) await (typeof task === "function" ? task() : task);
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
});

describe("Plan public HTTP contract", () => {
  it("lists a saved Plan only for the account that hosted it", async () => {
    const { response, body } = await createPlan("Bearer fixture-owner");
    expect(response.status).toBe(201);
    const otherPlan = (await createPlan("Bearer fixture-visitor")).body.plan.plan;

    const owner = await LIST(new Request(URL, { headers: { authorization: "Bearer fixture-owner" } }));
    expect(owner.headers.get("cache-control")).toContain("no-store");
    expect(await owner.json()).toEqual({
      plans: [{ id: body.plan.plan.id, title: "Friday near Bank", startTime: body.plan.plan.startTime }],
      total: 1,
    });

    const visitor = await LIST(new Request(`${URL}?owner=fixture-owner`, {
      headers: { authorization: "Bearer fixture-visitor" },
    }));
    expect(await visitor.json()).toEqual({
      plans: [{ id: otherPlan.id, title: otherPlan.title, startTime: otherPlan.startTime }],
      total: 1,
    });
    expect((await LIST(new Request(`${URL}?owner=fixture-owner`))).status).toBe(401);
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

  it("reopens, reorders and saves a pre-merge Plan without changing its actioned prefix", async () => {
    const created = await memoryPlanStore.create({
      creatorName: "Host",
      startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      stops: [
        { venueId: "venue-aihlwx", venueName: "The Horniman at Hays" },
        { venueId: "venue-xjf3n0", venueName: "Arnos Arms" },
        { venueId: "venue-3h52h", venueName: "The Elephant Inn" },
      ],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("Cannot seed historical Plan");
    const id = created.plan.plan.id;
    const arrival = await memoryPlanStore.addAction(id, created.memberToken, {
      type: "arrived", stopPosition: 0, venueId: "venue-aihlwx",
      expectedRouteRevision: 1, idempotencyKey: "historical-horniman-arrival",
    });
    expect(arrival.ok).toBe(true);
    const headers = { authorization: `Bearer ${created.memberToken}` };
    const read = await GET(new Request(`${URL}/${id}`, { headers }), ctx(id));
    expect(read.status).toBe(200);
    const state = await read.json() as PlanState;
    expect(state.stops[0]?.venueId).toBe("venue-aihlwx");
    const saved = await PATCH(new Request(`${URL}/${id}`, {
      method: "PATCH", headers,
      body: JSON.stringify({ expectedRouteRevision: 1, stops: [state.stops[0], state.stops[2], state.stops[1]] }),
    }), ctx(id));
    expect(saved.status).toBe(200);
    const result = await saved.json() as PlanState;
    expect(result.stops.map((stop) => stop.venueId)).toEqual(["venue-aihlwx", "venue-3h52h", "venue-xjf3n0"]);
    expect(result.stops[0]?.venueName).toBe("The Horniman at Hays");
    expect(result.actions).toEqual(state.actions);
    expect(result.plan.routeRevision).toBe(2);
  });

  it("creates a Plan from a recovered draft that names the merged Horniman", async () => {
    const draft = parsePlanDraft(JSON.stringify({
      title: "Recovered night", creatorName: "Host", startTime: "2026-11-19T19:00:00.000Z",
      conciergeQuery: "", stops: [{ key: 1, venueId: "venue-aihlwx", venueName: "Old label" }],
    }));
    expect(draft).not.toBeNull();
    const response = await CREATE(new Request(URL, {
      method: "POST", headers: { "idempotency-key": "recovered-horniman-draft" },
      body: JSON.stringify(draft),
    }));
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ plan: { stops: [
      { venueId: "venue-aihlwx", venueName: "The Horniman at Hays", position: 0 },
    ] } });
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

  it("restores host authority through a path-scoped HttpOnly session", async () => {
    const { response, body } = await createPlan();
    const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    const restored = await SESSION(new Request(`${URL}/${body.plan.plan.id}/session`, {
      headers: { cookie },
    }), ctx(body.plan.plan.id));
    expect(await restored.json()).toEqual({ active: true, role: "host", collaborationAuthorized: true });

    const updated = await PATCH(new Request(`${URL}/${body.plan.plan.id}`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${PLAN_HTTP_ONLY_SESSION}`, cookie },
      body: JSON.stringify({ status: "ready" }),
    }), ctx(body.plan.plan.id));
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ plan: { status: "ready" } });
  });

  it("exchanges a verified legacy bearer for the HttpOnly recovery session", async () => {
    const { body } = await createPlan();
    const exchanged = await EXCHANGE_SESSION(new Request(`${URL}/${body.plan.plan.id}/session`, {
      method: "POST",
      headers: { authorization: `Bearer ${body.memberToken}` },
    }), ctx(body.plan.plan.id));
    expect(exchanged.status).toBe(200);
    expect(await exchanged.json()).toEqual({ active: true, role: "host", collaborationAuthorized: true });
    expect(exchanged.headers.get("set-cookie")).toContain("HttpOnly");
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
    expect(preview.hostDisplayName).toBe("Karan");
    expect(preview.stopCount).toBe(2);
    expect(preview.stops).toBeUndefined();
    expect(preview.crew).toBeUndefined();
    // The user-entered title never reaches an uninvited viewer.
    expect(JSON.stringify(preview)).not.toContain("Friday near Bank");
  });

  it("returns full member state to a valid capability, with no environment to set", async () => {
    const { body } = await createPlan();
    const response = await GET(
      new Request(`${URL}/${body.plan.plan.id}`, {
        headers: { authorization: `Bearer ${body.memberToken}` },
      }),
      ctx(body.plan.plan.id),
    );
    expect(response.status).toBe(200);
    const state = await response.json() as PlanState;
    expect(state.plan.title).toBe("Friday near Bank");
    expect(state.crew.map((member) => member.name)).toEqual(["Karan"]);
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
      headers: { "idempotency-key": "plan-routes-classic-join" },
      body: JSON.stringify({ name: "Priya", inviteToken: classicToken }),
    }), ctx(body.plan.plan.id));
    expect(joined.status).toBe(200);
    const guest = await joined.json() as {
      plan: PlanState;
      memberToken: string;
      role: string;
      collaborationAuthorized: boolean;
    };
    expect(guest.plan.crew.map((member) => member.name)).toEqual(["Karan", "Priya"]);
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
      headers: { "idempotency-key": "plan-routes-classic-cross" },
      body: JSON.stringify({ name: "Mallory", inviteToken: classicToken }),
    }), ctx(wrongPlan.body.plan.plan.id));
    expect(cross.status).toBe(403);
    expect(await cross.json()).toMatchObject({ code: "PLAN_INVITE_INVALID" });
  });

  it("joins with a host invite and returns a private presence token", async () => {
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
      headers: { "idempotency-key": "plan-routes-guest-join" },
      body: JSON.stringify({ name: "Luna", inviteToken: invite.token }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(200);
    const joined = await response.json() as { plan: PlanState; memberToken: string; role: string };
    expect(joined.plan.crew.map((member) => member.name)).toEqual(["Karan", "Luna"]);
    expect(joined.memberToken).toMatch(/^[a-f0-9]{64}$/);
    expect(joined.role).toBe("guest");
    expect(JSON.stringify(joined.plan)).not.toContain(joined.memberToken);
  });

  it.each(["abandoned", "completed"] as const)("refuses a crew status once the Plan is %s and keeps the old one", async (status) => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    const post = () => PRESENCE(new Request(`${URL}/${id}/presence`, {
      method: "POST", body: JSON.stringify({ memberToken: body.memberToken, status: "here" }),
    }), ctx(id));
    for (const step of status === "completed" ? ["ready", "active", "completed"] as const : ["abandoned"] as const) {
      expect(await memoryPlanStore.update(id, body.memberToken, { status: step })).toMatchObject({ ok: true });
    }
    const response = await post();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "PLAN_CLOSED", retryable: false });
    const plan = await memoryPlanStore.get(id);
    expect(plan?.crew[0]?.status).toBe("in");
  });

  it("requires actual member authority for presence when the token is missing", async () => {
    const { body } = await createPlan();
    const response = await PRESENCE(new Request(`${URL}/${body.plan.plan.id}/presence`, {
      method: "POST",
      body: JSON.stringify({ status: "on_the_way" }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: expect.any(String), code: "PLAN_PRESENCE_REQUIRED", retryable: false,
    });
  });

  it("requires actual member authority for presence when only the HttpOnly marker remains", async () => {
    const { body } = await createPlan();
    const response = await PRESENCE(new Request(`${URL}/${body.plan.plan.id}/presence`, {
      method: "POST",
      body: JSON.stringify({ memberToken: PLAN_HTTP_ONLY_SESSION, status: "on_the_way" }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: expect.any(String), code: "PLAN_PRESENCE_REQUIRED", retryable: false,
    });
  });

  it("accepts an opaque presence bearer before a conflicting cookie and body", async () => {
    const { body } = await createPlan();
    const response = await PRESENCE(new Request(`${URL}/${body.plan.plan.id}/presence`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${body.memberToken}`,
        cookie: `pubmax_plan_member_${body.plan.plan.id}=wrong-cookie`,
      },
      body: JSON.stringify({ memberToken: "wrong-body", status: "on_the_way" }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ crew: [{ name: "Karan", status: "on_the_way" }] });
  });

  it("uses the real presence cookie before the body when the bearer is only the marker", async () => {
    const { response: created, body } = await createPlan();
    const cookie = created.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookie).toMatch(/^pubmax_plan_member_[0-9a-f-]{36}=[0-9a-f]{64}$/);
    const response = await PRESENCE(new Request(`${URL}/${body.plan.plan.id}/presence`, {
      method: "POST",
      headers: { authorization: `Bearer ${PLAN_HTTP_ONLY_SESSION}`, cookie },
      body: JSON.stringify({ memberToken: "wrong-body", status: "here" }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ crew: [{ name: "Karan", status: "here" }] });
  });

  it("keeps invalid status distinct when presence authority is valid", async () => {
    const { body } = await createPlan();
    const response = await PRESENCE(new Request(`${URL}/${body.plan.plan.id}/presence`, {
      method: "POST",
      headers: { authorization: `Bearer ${body.memberToken}` },
      body: JSON.stringify({ status: "not-a-crew-status" }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Choose a valid crew status.", code: "PLAN_PRESENCE_INVALID", retryable: false,
    });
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
      expect(await read.json()).toMatchObject({ crew: [{ name: "Karan", status: "here" }] });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("allows only the member token to change that member's live presence", async () => {
    const { body } = await createPlan();
    const denied = await PRESENCE(new Request(`${URL}/${body.plan.plan.id}/presence`, {
      method: "POST",
      body: JSON.stringify({ memberToken: "wrong", status: "on_the_way" }),
    }), ctx(body.plan.plan.id));
    expect(denied.status).toBe(403);

    const response = await PRESENCE(new Request(`${URL}/${body.plan.plan.id}/presence`, {
      method: "POST",
      body: JSON.stringify({ memberToken: body.memberToken, status: "here" }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(200);
    const state = await response.json() as PlanState;
    expect(state.crew[0]).toMatchObject({ name: "Karan", status: "here" });
  });

  it("lets the creator update Night Context and advance the Planned Night lifecycle", async () => {
    const { body } = await createPlan();
    const response = await PATCH(new Request(`${URL}/${body.plan.plan.id}`, {
      method: "PATCH",
      body: JSON.stringify({ memberToken: body.memberToken, status: "ready", context: { nightArea: "clapham", daypart: "after_work", partyType: "friends", groupSize: 4, budget: "value" } }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ plan: { status: "ready" }, context: { nightArea: "clapham", daypart: "after_work", groupSize: 4 } });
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
          { venueId: "venue-3h52h", venueName: "Ignored too" },
        ],
        context: { nightArea: "clapham", daypart: "evening", partyType: "friends", groupSize: 3, budget: "value" },
      }),
    }), ctx(body.plan.plan.id));

    expect(response.status).toBe(200);
    const state = await response.json() as PlanState;
    expect(state.plan.routeRevision).toBe(2);
    expect(state.stops).toEqual([
      { venueId: "venue-1f5ygjb", venueName: "The Bohemia", position: 0 },
      { venueId: "venue-xjf3n0", venueName: "Arnos Arms", position: 1 },
      { venueId: "venue-3h52h", venueName: "The Elephant Inn", position: 2 },
    ]);
    expect(state.context).toMatchObject({ nightArea: "clapham", daypart: "evening" });
    expect(JSON.stringify(state)).not.toContain(body.memberToken);
  });

  it("alerts eligible crew on each start move, skips a repeat, and caps a Plan at five an hour", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    const host = __seedMemoryOwnedProfile("plan_host", "plan-host-user");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    const muting = __seedMemoryOwnedProfile("muting_guest", "muting-guest-user");
    const blocked = __seedMemoryOwnedProfile("blocked_guest", "blocked-guest-user");
    __setMemoryPlanOwnerUserId(id, "plan-host-user");
    for (const profile of [guest, muting, blocked]) {
      expect((await memoryPlanStore.join(id, profile.handle, { userId: profile.userId! })).ok).toBe(true);
    }
    setSocialMemoryBlock(blocked.id, host.id, true);
    setSocialMemoryMute(muting.id, host.id, true);
    for (const profile of [host, guest, muting, blocked]) {
      await memoryPushTokenStore.writePlanOwner(
        { token: profile.handle, platform: "web" }, profile.userId!, 1, profile.handle, undefined, 0,
      );
    }
    await memoryPushTokenStore.save({ token: "public-web-device", platform: "web" });

    let revision = 1;
    const update = async (venueIds: string[]) => {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${body.memberToken}` },
        body: JSON.stringify({ expectedRouteRevision: revision, stops: venueIds.map((venueId) => ({ venueId })) }),
      }), ctx(id));
      expect(response.status).toBe(200);
      revision += 1;
      return (await response.json() as PlanState).stops[0]!.venueName;
    };
    const sentBodies = () => planEffects.send.mock.calls.map(([tokens, payload]) => {
      expect(tokens).toEqual([guest.handle]);
      expect(payload).toMatchObject({ title: "@plan_host", data: { url: "/plan" } });
      return payload.body;
    });

    await update(["venue-xjf3n0", "venue-3h52h", "venue-16pnwmm"]);
    await finishPlanAlerts();
    expect(planEffects.send).not.toHaveBeenCalled();

    const b = await update(["venue-1f5ygjb", "venue-xjf3n0", "venue-3h52h"]);
    await finishPlanAlerts();
    const c = await update(["venue-3h52h", "venue-xjf3n0", "venue-1f5ygjb"]);
    await finishPlanAlerts();
    expect(sentBodies()).toEqual([`Start moved to ${b}, 6:30 pm`, `Start moved to ${c}, 6:30 pm`]);

    deferPlanEditNotice(id);
    await finishPlanAlerts();
    expect(planEffects.send).toHaveBeenCalledTimes(2);

    const later = [];
    for (const venueIds of [
      ["venue-xjf3n0", "venue-3h52h", "venue-1f5ygjb"],
      ["venue-1f5ygjb", "venue-3h52h", "venue-xjf3n0"],
      ["venue-3h52h", "venue-1f5ygjb", "venue-xjf3n0"],
      ["venue-16pnwmm", "venue-1f5ygjb", "venue-3h52h"],
    ]) {
      later.push(await update(venueIds));
      await finishPlanAlerts();
    }
    expect(sentBodies().slice(2)).toEqual(later.slice(0, 3).map((name) => `Start moved to ${name}, 6:30 pm`));
  });

  it("releases a start claim when no member has a push target", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "plan-host-user");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "plan-host-user");
    await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! });

    for (const [index, venueId] of ["venue-1f5ygjb", "venue-3h52h", "venue-xjf3n0", "venue-16pnwmm", "venue-1f5ygjb"].entries()) {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${body.memberToken}` },
        body: JSON.stringify({ expectedRouteRevision: index + 1, stops: [{ venueId }] }),
      }), ctx(id));
      expect(response.status).toBe(200);
      await finishPlanAlerts();
    }
    expect(planEffects.send).not.toHaveBeenCalled();

    await memoryPushTokenStore.writePlanOwner({ token: guest.handle, platform: "web" }, guest.userId!, 1, guest.handle, undefined, 0);
    deferPlanEditNotice(id);
    await finishPlanAlerts();
    expect(planEffects.send).toHaveBeenCalledOnce();
    expect(planEffects.send.mock.calls[0]![0]).toEqual([guest.handle]);
  });

  it("releases a start claim when target lookup fails", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "plan-host-user");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "plan-host-user");
    await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! });
    await memoryPushTokenStore.writePlanOwner({ token: guest.handle, platform: "web" }, guest.userId!, 1, guest.handle, undefined, 0);
    const targetSpy = vi.spyOn(memoryPushTokenStore, "planTargets").mockRejectedValueOnce(new Error("lookup failed"));
    try {
      deferPlanEditNotice(id);
      await finishPlanAlerts();
      expect(planEffects.send).not.toHaveBeenCalled();
      deferPlanEditNotice(id);
      await finishPlanAlerts();
      expect(planEffects.send).toHaveBeenCalledOnce();
    } finally {
      targetSpy.mockRestore();
    }
  });

  it("releases a rate-limited start so it can be sent later", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "plan-host-user");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "plan-host-user");
    await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! });
    await memoryPushTokenStore.writePlanOwner({ token: guest.handle, platform: "web" }, guest.userId!, 1, guest.handle, undefined, 0);
    const venues = ["venue-1f5ygjb", "venue-3h52h", "venue-xjf3n0", "venue-16pnwmm", "venue-1f5ygjb", "venue-3h52h"];
    for (const [index, venueId] of venues.entries()) {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH", headers: { authorization: `Bearer ${body.memberToken}` },
        body: JSON.stringify({ expectedRouteRevision: index + 1, stops: [{ venueId }] }),
      }), ctx(id));
      expect(response.status).toBe(200);
      await finishPlanAlerts();
    }
    expect(planEffects.send).toHaveBeenCalledTimes(5);
    __resetPintDrops();
    deferPlanEditNotice(id);
    await finishPlanAlerts();
    expect(planEffects.send).toHaveBeenCalledTimes(6);
  });

  it("drops a claimed start alert when the start changes before delivery", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "plan-host-user");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "plan-host-user");
    await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! });
    await memoryPushTokenStore.writePlanOwner({ token: guest.handle, platform: "web" }, guest.userId!, 1, guest.handle, undefined, 0);

    const readTargets = memoryPushTokenStore.planTargets.bind(memoryPushTokenStore);
    const targetSpy = vi.spyOn(memoryPushTokenStore, "planTargets").mockImplementationOnce(async (...args) => {
      const targets = await readTargets(...args);
      const result = await memoryPlanStore.update(id, body.memberToken, {
        expectedRouteRevision: 2,
        stops: [{ venueId: "venue-3h52h", venueName: "The Elephant Inn", position: 0 }],
      });
      expect(result.ok).toBe(true);
      return targets;
    });
    try {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${body.memberToken}` },
        body: JSON.stringify({ expectedRouteRevision: 1, stops: [{ venueId: "venue-1f5ygjb" }] }),
      }), ctx(id));
      expect(response.status).toBe(200);
      await finishPlanAlerts();
      expect(planEffects.send).not.toHaveBeenCalled();
      const restored = await memoryPlanStore.update(id, body.memberToken, {
        expectedRouteRevision: 3,
        stops: [{ venueId: "venue-1f5ygjb", venueName: "Restored pub", position: 0 }],
      });
      expect(restored.ok).toBe(true);
      deferPlanEditNotice(id);
      await finishPlanAlerts();
      expect(planEffects.send).toHaveBeenCalledOnce();
      expect(planEffects.send.mock.calls[0]![1].body).toBe("Start moved to Restored pub, 6:30 pm");
    } finally {
      targetSpy.mockRestore();
    }
  });

  it("alerts a start move between two pubs that share a name", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "plan-host-user");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "plan-host-user");
    expect((await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! })).ok).toBe(true);
    await memoryPushTokenStore.writePlanOwner(
      { token: guest.handle, platform: "web" }, guest.userId!, 1, guest.handle, undefined, 0,
    );

    let revision = 1;
    const moveStartTo = async (venueId: string) => {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${body.memberToken}` },
        body: JSON.stringify({ expectedRouteRevision: revision, stops: [venueId, "venue-xjf3n0", "venue-3h52h"].map((stop) => ({ venueId: stop })) }),
      }), ctx(id));
      expect(response.status).toBe(200);
      revision += 1;
      await finishPlanAlerts();
    };

    await moveStartTo("venue-1g0tt6c");
    await moveStartTo("venue-sd46gn");
    expect(planEffects.send.mock.calls.map(([, payload]) => payload.body)).toEqual([
      "Start moved to The Red Lion, 6:30 pm",
      "Start moved to The Red Lion, 6:30 pm",
    ]);
  });

  it.each([
    ["signed out", null],
    ["without a handle", "plan-host-user"],
  ] as const)("alerts a guest without a handle when a host %s moves the start pub", async (_host, hostUserId) => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    if (hostUserId) __setMemoryPlanOwnerUserId(id, hostUserId);
    expect((await memoryPlanStore.join(id, "Sam", { userId: "plan-guest-user" })).ok).toBe(true);
    for (const account of [hostUserId, "plan-guest-user"]) {
      if (!account) continue;
      await memoryPushTokenStore.writePlanOwner(
        { token: `${account}-web`, platform: "web" }, account, 1, `${account}-session`, undefined, 0,
      );
    }

    const response = await PATCH(new Request(`${URL}/${id}`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${body.memberToken}` },
      body: JSON.stringify({ expectedRouteRevision: 1, stops: ["venue-1f5ygjb", "venue-xjf3n0", "venue-3h52h"].map((venueId) => ({ venueId })) }),
    }), ctx(id));
    expect(response.status).toBe(200);
    await finishPlanAlerts();
    expect(planEffects.send.mock.calls.map(([tokens]) => tokens)).toEqual([["plan-guest-user-web"]]);
  });

  it("alerts the crew once when the host confirms the shortlist pub and time", async () => {
    const venue = { venueId: "venue-xjf3n0", venueName: "Arnos Arms" };
    const saved = await memoryPlanStore.create({
      title: "Pub vote",
      startTime: new Date(Date.now() + 60 * 60_000).toISOString(),
      creatorName: "Host",
      stops: [venue],
    }, { shortlist: { options: [{ ...venue, lat: 51.6, lng: -0.1, listedPint: null, reasons: [] }], requestHash: "shortlist-alert" } });
    if (!saved.ok) throw new Error("Could not create the shortlist");
    const id = saved.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "plan-host-user");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "plan-host-user");
    expect((await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! })).ok).toBe(true);
    await memoryPushTokenStore.writePlanOwner(
      { token: "plan-guest-web", platform: "web" }, guest.userId!, 1, "plan-guest-session", undefined, 0,
    );
    const startTime = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const confirm = () => CONFIRM_SHORTLIST(new Request(`${URL}/${id}/shortlist`, {
      method: "POST",
      headers: { authorization: `Bearer ${saved.memberToken}` },
      body: JSON.stringify({ venueId: venue.venueId, startTime }),
    }), ctx(id));

    expect(await (await confirm()).json()).toMatchObject({ changed: true, shortlist: { confirmed: { startTime } } });
    await finishPlanAlerts();
    expect(planEffects.send.mock.calls.map(([tokens]) => tokens)).toEqual([["plan-guest-web"]]);
    expect(await (await confirm()).json()).toMatchObject({ changed: false });
    await finishPlanAlerts();
    expect(planEffects.send).toHaveBeenCalledTimes(1);
  });

  it("rejects unauthorized, stale, duplicate, and unknown canonical route replacements", async () => {
    const { body } = await createPlan();
    const valid = [
      { venueId: "venue-1f5ygjb" },
      { venueId: "venue-xjf3n0" },
      { venueId: "venue-3h52h" },
    ];
    const unauthorized = await PATCH(new Request(`${URL}/${body.plan.plan.id}`, {
      method: "PATCH", body: JSON.stringify({ memberToken: "wrong", expectedRouteRevision: 1, stops: valid }),
    }), ctx(body.plan.plan.id));
    expect(unauthorized.status).toBe(403);

    const stale = await PATCH(new Request(`${URL}/${body.plan.plan.id}`, {
      method: "PATCH", body: JSON.stringify({ memberToken: body.memberToken, expectedRouteRevision: 2, stops: valid }),
    }), ctx(body.plan.plan.id));
    expect(stale.status).toBe(409);

    const invalid = await PATCH(new Request(`${URL}/${body.plan.plan.id}`, {
      method: "PATCH", body: JSON.stringify({ memberToken: body.memberToken, expectedRouteRevision: 1, stops: [valid[0], valid[0], { venueId: "invented-pub" }] }),
    }), ctx(body.plan.plan.id));
    expect(invalid.status).toBe(400);
  });

  it("does not replace a terminal Planned Night route", async () => {
    const { body } = await createPlan();
    const abandoned = await PATCH(new Request(`${URL}/${body.plan.plan.id}`, {
      method: "PATCH", body: JSON.stringify({ memberToken: body.memberToken, status: "abandoned" }),
    }), ctx(body.plan.plan.id));
    expect(abandoned.status).toBe(200);

    const replacement = await PATCH(new Request(`${URL}/${body.plan.plan.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        memberToken: body.memberToken,
        expectedRouteRevision: 1,
        stops: [{ venueId: "venue-1f5ygjb" }, { venueId: "venue-xjf3n0" }, { venueId: "venue-3h52h" }],
      }),
    }), ctx(body.plan.plan.id));
    expect(replacement.status).toBe(400);
  });

  it("records explicit stop actions and completion without drink tracking", async () => {
    const { body } = await createPlan();
    const response = await ACTION(new Request(`${URL}/${body.plan.plan.id}/actions`, {
      method: "POST",
      headers: { "idempotency-key": "plan-routes-arrived" },
      body: JSON.stringify({ memberToken: body.memberToken, type: "arrived", stopPosition: 0 }),
    }), ctx(body.plan.plan.id));
    expect(response.status).toBe(201);
    const state = await response.json();
    expect(state.actions).toEqual([expect.objectContaining({ type: "arrived", stopPosition: 0 })]);

    const ending = await ACTION(new Request(`${URL}/${body.plan.plan.id}/actions`, {
      method: "POST",
      body: JSON.stringify({ memberToken: body.memberToken, type: "ending", ending: "get_home" }),
    }), ctx(body.plan.plan.id));
    expect(ending.status).toBe(400);
  });
});
