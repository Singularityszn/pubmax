import { beforeEach, describe, expect, it, vi } from "vitest";

// A Plan seat an account claimed acts only for that account. Every route under
// /api/plans/[id] that takes a seat capability is walked with five callers:
// the seat's own account, another signed-in account holding the stale cookies,
// a revoked account holding them, a signed-out holder, and a seat with no account.
// Check a required sign-in directly. Where a refusal could reveal a seat,
// compare it with the answer for an unknown token.

vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => false };
});
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  const { testAccountVerification } = await import("./helpers/inviteRsvpAccount");
  return {
    ...actual,
    verifyCallerAuth: testAccountVerification,
    callerUserId: async (request: Request) => {
      const verified = await testAccountVerification(request);
      return verified.status === "verified" ? verified.identity.id : null;
    },
  };
});
vi.mock("@/lib/socialAccessServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/socialAccessServer")>();
  return {
    ...actual,
    requireVerifiedSocialActor: async (request: Request) => {
      const id = request.headers.get("x-test-account");
      return id
        ? { ok: true, actor: { accountId: `account-${id}`, profileId: `profile-${id}`, handle: id }, authUserId: id }
        : { ok: false, status: 401, code: "SOCIAL_SIGN_IN_REQUIRED", error: "Sign in to use Social.", retryable: false };
    },
  };
});
vi.mock("@/lib/socialCrewStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/socialCrewStore")>();
  return { ...actual, createSocialCrewStore: () => ({ openWithPlan: async () => ({ crewId: "opened" }) }) };
});

import * as planRoute from "@/app/api/plans/[id]/route";
import * as actionsRoute from "@/app/api/plans/[id]/actions/route";
import * as beaconRoute from "@/app/api/plans/[id]/beacon/route";
import * as collaborationRoute from "@/app/api/plans/[id]/collaboration/route";
import * as completeRoute from "@/app/api/plans/[id]/complete/route";
import * as constraintsRoute from "@/app/api/plans/[id]/constraints/route";
import * as resolveRoute from "@/app/api/plans/[id]/constraints/[constraintId]/resolve/route";
import * as getinRoute from "@/app/api/plans/[id]/getin/route";
import * as groupPrefsRoute from "@/app/api/plans/[id]/group-prefs/route";
import * as rotateRoute from "@/app/api/plans/[id]/invite-rotate/route";
import * as inviteRsvpRoute from "@/app/api/plans/[id]/invite-rsvp/route";
import * as invitesRoute from "@/app/api/plans/[id]/invites/route";
import * as inviteRoute from "@/app/api/plans/[id]/invites/[inviteId]/route";
import * as redeemRoute from "@/app/api/plans/[id]/invites/redeem/route";
import * as liveLocationRoute from "@/app/api/plans/[id]/live-location/route";
import * as openCrewRoute from "@/app/api/plans/[id]/open-crew/route";
import * as palsRoute from "@/app/api/plans/[id]/pals/route";
import * as presenceRoute from "@/app/api/plans/[id]/presence/route";
import * as presentationRoute from "@/app/api/plans/[id]/presentation/route";
import * as proposalsRoute from "@/app/api/plans/[id]/proposals/route";
import * as decisionRoute from "@/app/api/plans/[id]/proposals/[proposalId]/decision/route";
import * as votesRoute from "@/app/api/plans/[id]/proposals/[proposalId]/votes/route";
import * as recapRoute from "@/app/api/plans/[id]/recap/route";
import * as sessionRoute from "@/app/api/plans/[id]/session/route";
import * as shortlistRoute from "@/app/api/plans/[id]/shortlist/route";
import * as usualDrinkRoute from "@/app/api/plans/[id]/usual-drink/route";
import * as vibeVotesRoute from "@/app/api/plans/[id]/vibe-votes/route";
import { AUTH_READ_COOKIE, mintAuthReadCredential } from "@/lib/authReadCredential.server";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
import { planMemberCookieName } from "@/lib/planMemberCapability";
import { claimPlanMembership } from "@/lib/planCrewIdentity";
import { __resetPlanCollaboration } from "@/lib/planCollaborationStore";
import { pendingPlanRecapFromCompletion, type PendingPlanRecap } from "@/lib/planRecap";
import { __resetMemoryPlans, planInviteToken, planMemberIdentity, planStore } from "@/lib/planStore";
import { __resetMemoryRsvps } from "@/lib/planInviteRsvpStore";
import { __resetMemoryProfiles } from "@/lib/profileStore";
import { accountWithHandle, AUTH_UNAVAILABLE_HEADERS } from "./helpers/inviteRsvpAccount";

const HOST = "hosta";
const GUEST = "guesta";
const OTHER = "otherb";
const userOf = (handle: string) => `user-${handle}`;
const GUESS_TOKEN = "f".repeat(64);
const FAKE_ID = "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f";
const ENDING = {
  ending: "get_home",
  endingSelection: { kind: "get_home", optionId: "transport:nearest-station", evidenceSnapshot: { label: "Nearest station", confidence: "unknown" } },
} as const;
const STOPS = [
  { venueId: "venue-1f5ygjb", venueName: "First" },
  { venueId: "venue-xjf3n0", venueName: "Second" },
  { venueId: "venue-3h52h", venueName: "Third" },
];

type Seat = "host" | "guest";
type Caller = "own" | "other" | "revoked" | "signedOut" | "unclaimed";
type Fixture = { planId: string; host: string; guest: string; inviteToken: string; recap: PendingPlanRecap | null };
type Call = (fixture: Fixture, headers: Record<string, string>) => Promise<Response>;
type Row = {
  route: string;
  seat: Seat;
  kind: "read" | "write";
  /** The route already reads the account from its Authorization header. */
  bearer?: true;
  completed?: true;
  call: Call;
};

const url = (planId: string, path = "") => `http://localhost/api/plans/${planId}${path}`;
function ctx<T extends Record<string, string>>(id: string, extra = {} as T): { params: Promise<{ id: string } & T> } {
  return { params: Promise.resolve({ id, ...extra }) };
}
const json = (body: unknown) => JSON.stringify(body);

function send(method: string, planId: string, path: string, headers: Record<string, string>, body?: unknown): Request {
  return new Request(url(planId, path), {
    method,
    headers: { "content-type": "application/json", "idempotency-key": `seat-${crypto.randomUUID()}`, ...headers },
    ...(body === undefined ? {} : { body: json(body) }),
  });
}

/** `ACCOUNTLESS_SEAT_ROUTES`, by this file's route names. */
const NO_ACCOUNT_ROUTES = ["GET /api/plans/[id]", "PATCH /api/plans/[id]", "GET getin", "POST invite-rotate", "GET presentation", "GET session", "POST session"];

const ROWS: Row[] = [
  { route: "GET /api/plans/[id]", seat: "guest", kind: "read", call: (f, h) => planRoute.GET(send("GET", f.planId, "", h), ctx(f.planId)) },
  { route: "PATCH /api/plans/[id]", seat: "host", kind: "write", call: (f, h) => planRoute.PATCH(send("PATCH", f.planId, "", h, { status: "ready" }), ctx(f.planId)) },
  { route: "POST actions", seat: "guest", kind: "write", call: (f, h) => actionsRoute.POST(send("POST", f.planId, "/actions", h, { type: "arrived", stopPosition: 0 }), ctx(f.planId)) },
  { route: "GET beacon", seat: "guest", kind: "read", call: (f, h) => beaconRoute.GET(send("GET", f.planId, "/beacon", h), ctx(f.planId)) },
  { route: "PUT beacon", seat: "host", kind: "write", call: (f, h) => beaconRoute.PUT(send("PUT", f.planId, "/beacon", h, { expectedRouteRevision: 1, expectedArrivalId: FAKE_ID, symbol: "star", note: "By the bar" }), ctx(f.planId)) },
  { route: "DELETE beacon", seat: "host", kind: "write", call: (f, h) => beaconRoute.DELETE(send("DELETE", f.planId, "/beacon", h, { expectedRouteRevision: 1, expectedArrivalId: FAKE_ID }), ctx(f.planId)) },
  { route: "GET collaboration", seat: "guest", kind: "read", call: (f, h) => collaborationRoute.GET(send("GET", f.planId, "/collaboration", h), ctx(f.planId)) },
  { route: "GET complete", seat: "guest", kind: "read", call: (f, h) => completeRoute.GET(send("GET", f.planId, "/complete", h), ctx(f.planId)) },
  {
    route: "POST complete", seat: "host", kind: "write",
    call: (f, h) => completeRoute.POST(send("POST", f.planId, "/complete", h, { ...ENDING, expectedRouteRevision: 1 }), ctx(f.planId)),
  },
  { route: "POST constraints", seat: "guest", kind: "write", call: (f, h) => constraintsRoute.POST(send("POST", f.planId, "/constraints", h, { kind: "other", value: "Step-free please" }), ctx(f.planId)) },
  { route: "POST constraints/[constraintId]/resolve", seat: "host", kind: "write", call: (f, h) => resolveRoute.POST(send("POST", f.planId, `/constraints/${FAKE_ID}/resolve`, h, {}), ctx(f.planId, { constraintId: FAKE_ID })) },
  { route: "GET getin", seat: "guest", kind: "read", call: (f, h) => getinRoute.GET(send("GET", f.planId, "/getin", h), ctx(f.planId)) },
  { route: "GET group-prefs", seat: "guest", kind: "read", call: (f, h) => groupPrefsRoute.GET(send("GET", f.planId, "/group-prefs", h), ctx(f.planId)) },
  { route: "POST group-prefs", seat: "guest", kind: "write", call: (f, h) => groupPrefsRoute.POST(send("POST", f.planId, "/group-prefs", h, { budgetBand: "standard", atmosphereChip: "cosy" }), ctx(f.planId)) },
  { route: "DELETE group-prefs", seat: "guest", kind: "write", call: (f, h) => groupPrefsRoute.DELETE(send("DELETE", f.planId, "/group-prefs", h, {}), ctx(f.planId)) },
  { route: "POST invite-rotate", seat: "host", kind: "write", call: (f, h) => rotateRoute.POST(send("POST", f.planId, "/invite-rotate", h, {}), ctx(f.planId)) },
  { route: "POST invite-rsvp", seat: "guest", kind: "write", bearer: true, call: (f, h) => inviteRsvpRoute.POST(send("POST", f.planId, "/invite-rsvp", h, { inviteToken: f.inviteToken, status: "going" }), ctx(f.planId)) },
  { route: "DELETE invite-rsvp", seat: "host", kind: "write", bearer: true, call: (f, h) => inviteRsvpRoute.DELETE(send("DELETE", f.planId, "/invite-rsvp", h, { rsvpId: FAKE_ID }), ctx(f.planId)) },
  { route: "POST invites", seat: "host", kind: "write", call: (f, h) => invitesRoute.POST(send("POST", f.planId, "/invites", h, {}), ctx(f.planId)) },
  { route: "DELETE invites/[inviteId]", seat: "host", kind: "write", call: (f, h) => inviteRoute.DELETE(send("DELETE", f.planId, `/invites/${FAKE_ID}`, h, {}), ctx(f.planId, { inviteId: FAKE_ID })) },
  { route: "POST invites/redeem", seat: "guest", kind: "write", call: (f, h) => redeemRoute.POST(send("POST", f.planId, "/invites/redeem", h, { inviteToken: f.inviteToken }), ctx(f.planId)) },
  { route: "GET live-location", seat: "guest", kind: "read", call: (f, h) => liveLocationRoute.GET(send("GET", f.planId, "/live-location", h), ctx(f.planId)) },
  { route: "PUT live-location", seat: "guest", kind: "write", call: (f, h) => liveLocationRoute.PUT(send("PUT", f.planId, "/live-location", h, { latitude: 51.51, longitude: -0.12, accuracyM: 20 }), ctx(f.planId)) },
  { route: "DELETE live-location", seat: "guest", kind: "write", call: (f, h) => liveLocationRoute.DELETE(send("DELETE", f.planId, "/live-location", h), ctx(f.planId)) },
  {
    route: "POST open-crew", seat: "host", kind: "write", bearer: true,
    call: (f, h) => openCrewRoute.POST(send("POST", f.planId, "/open-crew", h, { capacity: 6, meetingVenueId: "venue-xjf3n0", description: "Three pubs, a pint at each." }), ctx(f.planId)),
  },
  { route: "GET pals", seat: "guest", kind: "read", call: (f, h) => palsRoute.GET(send("GET", f.planId, "/pals", h), ctx(f.planId)) },
  { route: "POST presence", seat: "guest", kind: "write", call: (f, h) => presenceRoute.POST(send("POST", f.planId, "/presence", h, { status: "on_the_way" }), ctx(f.planId)) },
  { route: "GET presentation", seat: "guest", kind: "read", call: (f, h) => presentationRoute.GET(send("GET", f.planId, "/presentation", h), ctx(f.planId)) },
  { route: "PUT presentation", seat: "host", kind: "write", call: (f, h) => presentationRoute.PUT(send("PUT", f.planId, "/presentation", h, { mysteryEnabled: true, expectedRouteRevision: 1 }), ctx(f.planId)) },
  {
    route: "POST proposals", seat: "guest", kind: "write",
    call: (f, h) => proposalsRoute.POST(send("POST", f.planId, "/proposals", h, { reason: "Closer to the station", expectedRouteRevision: 1, stops: [...STOPS].reverse() }), ctx(f.planId)),
  },
  { route: "POST proposals/[proposalId]/decision", seat: "host", kind: "write", call: (f, h) => decisionRoute.POST(send("POST", f.planId, `/proposals/${FAKE_ID}/decision`, h, { decision: "rejected" }), ctx(f.planId, { proposalId: FAKE_ID })) },
  { route: "POST proposals/[proposalId]/votes", seat: "guest", kind: "write", call: (f, h) => votesRoute.POST(send("POST", f.planId, `/proposals/${FAKE_ID}/votes`, h, { value: "approve" }), ctx(f.planId, { proposalId: FAKE_ID })) },
  { route: "GET recap", seat: "guest", kind: "read", call: (f, h) => recapRoute.GET(send("GET", f.planId, "/recap", h), ctx(f.planId)) },
  { route: "POST recap", seat: "host", kind: "write", bearer: true, completed: true, call: (f, h) => recapRoute.POST(send("POST", f.planId, "/recap", h, { recap: f.recap }), ctx(f.planId)) },
  { route: "GET session", seat: "guest", kind: "read", call: (f, h) => sessionRoute.GET(send("GET", f.planId, "/session", h), ctx(f.planId)) },
  { route: "POST session", seat: "guest", kind: "write", call: (f, h) => sessionRoute.POST(send("POST", f.planId, "/session", h), ctx(f.planId)) },
  { route: "GET shortlist", seat: "host", kind: "read", call: (f, h) => shortlistRoute.GET(send("GET", f.planId, "/shortlist", h), ctx(f.planId)) },
  { route: "POST shortlist", seat: "host", kind: "write", call: (f, h) => shortlistRoute.POST(send("POST", f.planId, "/shortlist", h, { venueId: "venue-xjf3n0", startTime: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString() }), ctx(f.planId)) },
  { route: "POST usual-drink", seat: "guest", kind: "write", call: (f, h) => usualDrinkRoute.POST(send("POST", f.planId, "/usual-drink", h, { usualDrink: "beer" }), ctx(f.planId)) },
  { route: "POST vibe-votes", seat: "guest", kind: "write", call: (f, h) => vibeVotesRoute.POST(send("POST", f.planId, "/vibe-votes", h, { vibe: "lit" }), ctx(f.planId)) },
];

async function fixture(claimed: boolean, completed: boolean): Promise<Fixture> {
  __resetMemoryPlans();
  __resetMemoryRsvps();
  __resetPlanCollaboration();
  const created = await planStore().create({
    title: "Friday crawl",
    creatorName: "Host",
    startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    stops: STOPS,
  }, { idempotencyKey: `seat-plan-${crypto.randomUUID()}` });
  if (!created.ok) throw new Error("Plan fixture failed");
  const planId = created.plan.plan.id;
  const joined = await planStore().join(planId, "Guest", {
    collaborationAuthorized: true,
    idempotencyKey: `seat-guest-${crypto.randomUUID()}`,
    ...(claimed ? { userId: userOf(GUEST) } : {}),
  });
  if (!joined.ok) throw new Error("Guest fixture failed");
  if (claimed) {
    const host = await planMemberIdentity(planId, created.memberToken);
    expect(await claimPlanMembership(planId, host!.memberId, userOf(HOST))).toBe("claimed");
  }
  const invite = await planInviteToken(planId);
  if (!invite.ok || !invite.inviteToken) throw new Error("Invite fixture failed");
  let recap: PendingPlanRecap | null = null;
  if (completed) {
    expect((await planStore().addAction(planId, created.memberToken, { type: "arrived", stopPosition: 0, idempotencyKey: `seat-arrive-${crypto.randomUUID()}` })).ok).toBe(true);
    const done = await planStore().complete(planId, created.memberToken, { ...ENDING, expectedRouteRevision: 1 });
    if (!done.ok) throw new Error(`Completion fixture failed: ${done.error}`);
    recap = pendingPlanRecapFromCompletion(done.completion, "Friday crawl");
  }
  return { planId, host: created.memberToken, guest: joined.memberToken, inviteToken: invite.inviteToken, recap };
}

const readCredential = (handle: string) => `${AUTH_READ_COOKIE}=${encodeURIComponent(mintAuthReadCredential(userOf(handle))!)}`;

/** The account a caller speaks for, and where the route reads it from. */
function headersFor(row: Row, fixture: Fixture, caller: Caller, token: string): Record<string, string> {
  const owner = row.seat === "host" ? HOST : GUEST;
  const liveAccount = caller === "own" ? owner : caller === "other" ? OTHER : null;
  const seatCookie = `${planMemberCookieName(fixture.planId)}=${encodeURIComponent(token)}`;
  if (caller === "unclaimed" && row.bearer) return { cookie: seatCookie, "x-test-account": userOf(OTHER) };
  if (caller === "unclaimed" || caller === "signedOut") return { cookie: seatCookie };
  const cookie = `${seatCookie}; ${readCredential(owner)}`;
  if (row.bearer) {
    return { cookie, ...(liveAccount ? { "x-test-account": userOf(liveAccount) } : {}) };
  }
  return {
    cookie,
    "x-plan-seat": PLAN_HTTP_ONLY_SESSION,
    ...(liveAccount ? { "x-test-account": userOf(liveAccount) } : {}),
  };
}

async function signature(response: Response): Promise<string> {
  const body = await response.clone().json().catch(() => null) as Record<string, unknown> | null;
  const keys = body && typeof body === "object" ? Object.keys(body).sort().join(",") : "";
  return `${response.status} ${String(body?.code ?? "")} ${String(body?.visibility ?? "")} ${String(body?.active ?? "")} [${keys}]`;
}

beforeEach(async () => {
  __resetMemoryProfiles();
  for (const handle of [HOST, GUEST, OTHER]) await accountWithHandle(handle);
});

it.each([
  ["PATCH", "", planRoute.PATCH],
  ["POST", "/invite-rotate", rotateRoute.POST],
  ["PUT", "/presentation", presentationRoute.PUT],
] as const)("bounds the body of %s /api/plans/[id]%s before using a seat", async (method, path, handle) => {
  const { planId } = await fixture(true, false);
  const request = send(method, planId, path, {}, { padding: "x".repeat(64 * 1024) });
  const response = await handle(request, ctx(planId));
  expect(response.status).toBe(413);
  expect(await response.json()).toMatchObject({ code: "PAYLOAD_TOO_LARGE" });

  const declared = send(method, planId, path, { "content-length": "65537" }, {});
  expect((await handle(declared, ctx(planId))).status).toBe(413);
  expect(declared.bodyUsed).toBe(false);
});

describe.each(ROWS)("$route", (row) => {
  async function request(caller: Caller, token?: string) {
    const current = await fixture(caller !== "unclaimed", row.completed === true);
    const headers = headersFor(row, current, caller, token ?? current[row.seat]);
    return signature(await row.call(current, headers));
  }

  it("reserves a claimed seat for its account", async () => {
    for (const caller of ["other", "signedOut", "revoked"] as const) {
      const seat = await request(caller);
      if (caller !== "other" && row.kind === "write" && !row.bearer) {
        expect(seat, caller).toMatch(caller === "signedOut" ? /^401 PLAN_SIGN_IN_REQUIRED / : /^401 /);
      } else {
        expect(seat, caller).toBe(await request(caller, GUESS_TOKEN));
      }
    }
    const wrongSeat = await request("own", GUESS_TOKEN);
    const seat = await request("own");
    expect(seat).not.toBe(wrongSeat);
    expect(seat).not.toMatch(/^(401|503) /);
  });

  it("gives an unclaimed seat only the permitted reads and writes", async () => {
    if (NO_ACCOUNT_ROUTES.includes(row.route)) {
      const wrongSeat = await request("unclaimed", GUESS_TOKEN);
      const seat = await request("unclaimed");
      expect(seat).not.toBe(wrongSeat);
      expect(seat).not.toMatch(/^(401|503) /);
    } else if (row.kind === "read" || row.route.endsWith("invite-rsvp")) {
      expect(await request("unclaimed")).toBe(await request("unclaimed", GUESS_TOKEN));
    } else {
      expect(await request("unclaimed")).toMatch(/^401 PLAN_ACCOUNT_REQUIRED /);
    }
  });
});

describe.each(ROWS.filter(row => row.kind === "read" || row.route === "POST session"))("$route with both old cookies", row => {
  it("refuses the departing member after sign-out or a failed account save", async () => {
    const current = await fixture(true, row.route === "GET recap");
    const owner = row.seat === "host" ? HOST : GUEST;
    const cookie = `${planMemberCookieName(current.planId)}=${current[row.seat]}; ${readCredential(owner)}`;
    const refused = await signature(await row.call(current, { cookie: `${planMemberCookieName(current.planId)}=${GUESS_TOKEN}` }));
    for (const headers of [
      { cookie },
      { cookie, "x-plan-seat": PLAN_HTTP_ONLY_SESSION, "x-test-account": userOf(OTHER) },
      { cookie, "x-plan-seat": current[row.seat], authorization: `Bearer ${userOf(owner)}` },
    ] as Record<string, string>[]) {
      const response = await row.call(current, headers);
      if (row.route === "POST session") expect(response.status).toBe(401);
      else expect(await signature(response)).toBe(refused);
      expect(response.headers.get("set-cookie")).toBeNull();
    }
  });
});

describe.each(ROWS.filter(row => row.kind === "read"))("$route while account verification is down", row => {
  it("answers a claimed seat with a retryable 503 and no Plan data", async () => {
    const current = await fixture(true, row.route === "GET recap");
    const response = await row.call(current, {
      cookie: `${planMemberCookieName(current.planId)}=${encodeURIComponent(current[row.seat])}`,
      "x-plan-seat": PLAN_HTTP_ONLY_SESSION,
      ...AUTH_UNAVAILABLE_HEADERS,
    });
    const body = await response.json() as { retryable?: unknown };
    expect(response.status).toBe(503);
    expect(body.retryable).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/Friday crawl|First|Second|Third/);
  });
});

it("refuses every live-location write after the account session is revoked", async () => {
  const current = await fixture(true, false);
  const cookie = `${planMemberCookieName(current.planId)}=${current.guest}; ${readCredential(GUEST)}`;
  const status = (route: string) => ROWS.find((row) => row.route === route)!.call(current, { cookie }).then((response) => response.status);
  expect(await status("PUT live-location")).toBe(401);
  expect(await status("DELETE live-location")).toBe(401);
});

describe("GET vibe-votes", () => {
  it("answers every caller the same public tally", async () => {
    const current = await fixture(true, false);
    const answers = await Promise.all([current.guest, GUESS_TOKEN].map(async (token) => signature(
      await vibeVotesRoute.GET(send("GET", current.planId, "/vibe-votes", { cookie: `${planMemberCookieName(current.planId)}=${token}` }), ctx(current.planId)),
    )));
    expect(answers[0]).toBe(answers[1]);
  });
});
