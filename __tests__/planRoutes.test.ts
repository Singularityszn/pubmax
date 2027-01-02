import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/planStore", async (original) => (await import("./helpers/planSeatAccount")).seatsActForTheirHolder(await original<typeof import("@/lib/planStore")>()));
vi.mock("@/lib/planSeatAccount.server", async (original) => (await import("./helpers/planSeatAccount")).seatsDoEverything(await original<typeof import("@/lib/planSeatAccount.server")>()));
vi.mock("@/lib/planInviteRsvpAccount.server", async (original) => (await import("./helpers/inviteRsvpAccount")).signedInPlanSaves(await original<typeof import("@/lib/planInviteRsvpAccount.server")>()));
const planEffects = vi.hoisted(() => ({
  after: vi.fn<(task: Promise<unknown> | (() => Promise<unknown>)) => void>(),
  deferPlanEditNotice: vi.fn(),
}));
vi.mock("next/server", async (original) => ({ ...await original<typeof import("next/server")>(), after: planEffects.after }));
vi.mock("@/lib/planCrewAlerts.server", () => ({ deferPlanEditNotice: planEffects.deferPlanEditNotice }));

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
import { GET as SESSION, POST as EXCHANGE_SESSION } from "@/app/api/plans/[id]/session/route";
import { POST as VOTE } from "@/app/api/invite/[token]/vote/route";
import { POST as CONFIRM_SHORTLIST } from "@/app/api/plans/[id]/shortlist/route";
import { __resetPlanCollaboration } from "@/lib/planCollaborationStore";
import { PLAN_MEMBER_SESSION_MAX_AGE_SECONDS } from "@/lib/planMemberCapability";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
import { __resetMemoryPlans, memoryPlanStore } from "@/lib/planStore";
import { memoryPlans } from "@/lib/planMemory.server";
import { __resetPintDrops } from "@/lib/pintDrops";
import type { PlanState } from "@/lib/plan";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import { __resetMemoryPushTokens } from "@/lib/pushTokenStore";
import { clearSocialMemoryBlocks } from "@/lib/socialBlockMemory";
import { parsePlanDraft } from "@/lib/planDraft";
import { accountWithHandle, signedInAs } from "./helpers/inviteRsvpAccount";

const URL = "http://localhost/api/plans";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const tomorrow = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

async function createPlan(authorization?: string, startTime = "2026-07-11T17:30:00.000Z") {
  const response = await CREATE(new Request(URL, {
    method: "POST",
    headers: {
      "idempotency-key": `plan-routes-${crypto.randomUUID()}`,
      ...(authorization ? { authorization, ...signedInAs(authorization.replace(/^Bearer /, "")) } : {}),
    },
    body: JSON.stringify({
      title: "Friday near Bank",
      startTime,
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
    const hosted = await createPlan("Bearer fixture-owner", tomorrow());
    expect(hosted.response.status).toBe(201);
    const joined = await createPlan("Bearer fixture-visitor", tomorrow());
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

  it("saves published crawl details through the existing update contract and keeps its invite token", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    const headers = { authorization: `Bearer ${body.memberToken}` };
    const beforeResponse = await GET(new Request(`${URL}/${id}`, { headers }), ctx(id));
    const before = await beforeResponse.json() as PlanState & { inviteToken: string };

    const patch = async (changes: object) => {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH", headers, body: JSON.stringify(changes),
      }), ctx(id));
      expect(response.status).toBe(200);
      return response.json() as Promise<PlanState>;
    };
    const context = { nightArea: "clapham", daypart: "evening", partyType: "friends", budget: "value", drinkCategory: "beer" };
    const details = {
      title: "Friday by the river",
      startTime: "2026-12-11T19:00:00.000Z",
      note: "Meet by the front door",
      drinkCategory: "beer",
    };
    const { inviteDetails } = await import("@/lib/planInviteDetails");
    const meet = Date.parse(details.startTime);
    const eventSchedule = { meet, start: meet + 36 * 60_000, finish: meet + 150 * 60_000, walk: null,
      venues: before.stops.map(stop => stop.venueId), attendee: "private@example.org" };
    const event = { ...context, stopCount: 2, eventSchedule };
    const after = await patch({ expectedRouteRevision: 1, context: event, planDetails: details });
    expect(after.context?.eventSchedule).not.toHaveProperty("attendee");
    expect(inviteDetails(after, []).event?.label).toContain("21:30");
    eventSchedule.finish = Date.parse("2026-12-12T00:15:00Z");
    await patch({ expectedRouteRevision: 1, context: event, planDetails: details });
    expect(after.plan).toMatchObject({ ...details, routeRevision: 1 });
    expect(planEffects.deferPlanEditNotice).toHaveBeenCalledWith(id);
    const afterRead = await GET(new Request(`${URL}/${id}`, { headers }), ctx(id));
    const current = await afterRead.json();
    expect(current.inviteToken).toBe(before.inviteToken);
    expect(inviteDetails(current, []).event?.label).toMatch(/Sat,? 12 Dec, 00:15/);

    // The durable route write replaces the whole context, including the invite note.
    const stops = [...body.plan.stops, { venueId: "venue-3h52h", venueName: "The Elephant Inn" }];
    const updated = await patch({ expectedRouteRevision: 1, stops, context: { ...context, stopCount: 3, note: "Stale draft" } });
    expect(updated.context).toMatchObject({ stopCount: 3, note: details.note });
    expect(updated.plan.note).toBe(details.note);
    const cleared = await patch({ expectedRouteRevision: 2, context, planDetails: { ...details, note: null } });
    expect(cleared.context).toMatchObject({ note: null });
    expect(cleared.plan.note).toBeNull();
  });

  it("edits a Plan without NightContext twice without writing partial context", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    const headers = { authorization: `Bearer ${body.memberToken}` };
    const stored = memoryPlans.get(id);
    expect(stored?.context).toBeNull();

    for (const [title, startTime] of [
      ["Friday near Bank", "2026-12-11T19:00:00.000Z"],
      ["Friday by the river", "2026-12-11T19:30:00.000Z"],
    ]) {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ expectedRouteRevision: 1, planDetails: { title, startTime } }),
      }), ctx(id));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ plan: { title, startTime } });
      expect(memoryPlans.get(id)?.context).toBeNull();
    }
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
      error: "Choose pubs from the map.",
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
    expect(state.crew.map((member) => member.name)).toEqual(["@test_host"]);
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
    const { response: created, body } = await createPlan(undefined, tomorrow());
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
    expect(await response.json()).toMatchObject({ crew: [{ name: "@test_host", status: "on_the_way" }] });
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
    expect(await response.json()).toMatchObject({ crew: [{ name: "@test_host", status: "here" }] });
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
      error: "Choose a valid status.", code: "PLAN_PRESENCE_INVALID", retryable: false,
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
        error: "Wait a moment, then try again.", code: "PLAN_PRESENCE_RATE_LIMITED", retryable: true,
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
    expect(state.crew[0]).toMatchObject({ name: "@test_host", status: "here" });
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
