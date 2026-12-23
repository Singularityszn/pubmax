import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

const isLimitedMock = vi.hoisted(() => vi.fn(async () => false));

// F9 (token rotate/revoke) + F10 (guest-list caps) — invite hardening bundle.
// Mirrors __tests__/planInviteRsvpModerationRoute.test.ts's harness shape.

vi.mock("server-only", () => ({}));
vi.mock("@/lib/planInviteRsvpAccount.server", async (original) => (await import("./helpers/inviteRsvpAccount")).signedInPlanSaves(await original<typeof import("@/lib/planInviteRsvpAccount.server")>()));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: isLimitedMock };
});
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  const { testAccountVerification } = await import("./helpers/inviteRsvpAccount");
  return { ...actual, verifyCallerAuth: testAccountVerification };
});

import { POST as CREATE } from "@/app/api/plans/route";
import { GET as GET_PLAN } from "@/app/api/plans/[id]/route";
import { POST as JOIN } from "@/app/api/plans/[id]/join/route";
import { POST as CREATE_INVITE } from "@/app/api/plans/[id]/invites/route";
import { POST as ROTATE } from "@/app/api/plans/[id]/invite-rotate/route";
import { GET as READ_RSVP, POST as RSVP } from "@/app/api/invite/[token]/rsvp/route";
import { GET as READ_REACTIONS, POST as REACT } from "@/app/api/invite/[token]/reactions/route";
import { DELETE as REMOVE_RSVP, POST as UPDATE_RSVP } from "@/app/api/plans/[id]/invite-rsvp/route";
import { GET as SESSION } from "@/app/api/plans/[id]/session/route";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
import { AUTH_READ_COOKIE, mintAuthReadCredential } from "@/lib/authReadCredential.server";
import { __resetPlanCollaboration } from "@/lib/planCollaborationStore";
import { __resetMemoryPlans, planMemberIdentity, planStore } from "@/lib/planStore";
import * as planStoreModule from "@/lib/planStore";
import { __resetMemoryRsvps } from "@/lib/planInviteRsvpStore";
import { GUEST_LIST_DISPLAY_CAP, RSVP_PLAN_CEILING } from "@/lib/planInvite";
import { rsvpStore } from "@/lib/planInviteRsvpStore";
import { inviteRsvpSubmitterHash } from "@/lib/planInviteRsvpAccount.server";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import { readCredentialCookie } from "./helpers/planSeatAccount";
import { accountWithHandle, signedInAs } from "./helpers/inviteRsvpAccount";

const PLANS_URL = "http://localhost/api/plans";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const tokenCtx = (token: string) => ({ params: Promise.resolve({ token }) });
const route = [{ venueId: "venue-1f5ygjb" }, { venueId: "venue-xjf3n0" }, { venueId: "venue-3h52h" }];

beforeEach(() => {
  isLimitedMock.mockReset();
  isLimitedMock.mockResolvedValue(false);
  __resetMemoryPlans();
  __resetMemoryRsvps();
  __resetPlanCollaboration();
  __resetMemoryProfiles();
  vi.restoreAllMocks();
});

async function reply(inviteToken: string, handle: string, status: string): Promise<Response> {
  return RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
    method: "POST",
    headers: await accountWithHandle(handle),
    body: JSON.stringify({ status }),
  }), tokenCtx(inviteToken));
}

async function createPlan() {
  const startTime = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const response = await CREATE(new Request(PLANS_URL, {
    method: "POST",
    headers: { "idempotency-key": `invite-hardening-${crypto.randomUUID()}` },
    body: JSON.stringify({ startTime, creatorName: "Host", stops: route }),
  }));
  return (await response.json()) as { plan: { plan: { id: string } }; memberToken: string; role: string };
}

async function ownInviteToken(planId: string, memberToken: string, hostUserId = "test-host"): Promise<string> {
  const response = await GET_PLAN(
    new Request(`${PLANS_URL}/${planId}`, { headers: { "x-plan-seat": memberToken, ...signedInAs(hostUserId), cookie: await readCredentialCookie(hostUserId) } }),
    ctx(planId),
  );
  const body = (await response.json()) as { inviteToken?: string | null };
  expect(body.inviteToken).toBeTruthy();
  return body.inviteToken as string;
}

it("reads replies only through a live invite", async () => {
  const host = await createPlan();
  const id = host.plan.plan.id;
  const token = await ownInviteToken(id, host.memberToken);
  expect((await reply(token, "retry_guest", "going")).status).toBe(200);
  const request = () => new Request(`http://localhost/api/invite/${token}/rsvp`);
  const response = await READ_RSVP(request(), tokenCtx(token));
  expect(await response.json()).toMatchObject({ summary: { counts: { going: 1 } } });
    const rotated = await ROTATE(new Request(`${PLANS_URL}/${id}/invite-rotate`, {
      method: "POST",
      headers: { cookie: await readCredentialCookie("test-host") },
      body: JSON.stringify({ memberToken: host.memberToken }),
    }), ctx(id));
    expect(rotated.status).toBe(200);
  expect((await READ_RSVP(request(), tokenCtx(token))).status).toBe(404);
});

describe("a stale seat cookie on a shared device", () => {
  const readCredential = (userId: string) => `${AUTH_READ_COOKIE}=${encodeURIComponent(mintAuthReadCredential(userId)!)}`;

  async function hostedBy(userId: string) {
    const response = await CREATE(new Request(PLANS_URL, {
      method: "POST",
      headers: { "idempotency-key": `stale-seat-${crypto.randomUUID()}`, ...signedInAs(userId) },
      body: JSON.stringify({ startTime: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(), stops: route }),
    }));
    expect(response.status).toBe(201);
    const body = await response.json() as { plan: { plan: { id: string } }; memberToken: string };
    const planId = body.plan.plan.id;
    return { planId, cookie: response.headers.get("set-cookie")!.split(";")[0]!, inviteToken: await ownInviteToken(planId, body.memberToken, userId) };
  }

  async function guestSeat(inviteToken: string, handle: string) {
    const going = await reply(inviteToken, handle, "going");
    expect(going.status).toBe(200);
    return going.headers.get("set-cookie")!.split(";")[0]!;
  }

  function session(planId: string, cookie: string, userId: string) {
    return SESSION(new Request(`${PLANS_URL}/${planId}/session`, { headers: { cookie, "x-plan-seat": PLAN_HTTP_ONLY_SESSION, ...signedInAs(userId) } }), ctx(planId));
  }

  it("does not restore another account's host or guest seat to the signed-in account", async () => {
    const plan = await hostedBy("user-a");
    const guestCookie = await guestSeat(plan.inviteToken, "guest_a");

    expect(await (await session(plan.planId, `${plan.cookie}; ${readCredential("user-a")}`, "user-a")).json()).toMatchObject({ active: true, role: "host" });
    expect(await (await session(plan.planId, `${plan.cookie}; ${readCredential("user-b")}`, "user-b")).json()).toEqual({ active: false });
    expect(await (await session(plan.planId, `${guestCookie}; ${readCredential("user-guest_a")}`, "user-guest_a")).json()).toMatchObject({ active: true, role: "guest" });
    expect(await (await session(plan.planId, `${guestCookie}; ${readCredential("user-b")}`, "user-b")).json()).toEqual({ active: false });
  });

  it("lets only the host account remove a reply with the host seat cookie", async () => {
    const plan = await hostedBy("user-a");
    await guestSeat(plan.inviteToken, "priya");
    const rsvpId = (await rsvpStore().summarize(plan.planId)).guests[0]!.id;
    const remove = (headers: Record<string, string>) => REMOVE_RSVP(new Request(`${PLANS_URL}/${plan.planId}/invite-rsvp`, {
      method: "DELETE",
      headers: { cookie: plan.cookie, ...headers },
      body: JSON.stringify({ rsvpId }),
    }), ctx(plan.planId));

    const otherAccount = await remove(signedInAs("user-b"));
    expect(otherAccount.status).toBe(403);
    expect(await otherAccount.json()).toMatchObject({ code: "PLAN_INVITE_RSVP_FORBIDDEN" });
    const signedOut = await remove({});
    expect(signedOut.status).toBe(401);
    expect(await signedOut.json()).toMatchObject({ code: "UNAUTHENTICATED" });
    expect(await rsvpStore().summarize(plan.planId)).toMatchObject({ counts: { going: 1 } });

    expect((await remove(signedInAs("user-a"))).status).toBe(200);
    expect(await rsvpStore().summarize(plan.planId)).toMatchObject({ counts: { going: 0 } });
  });

  it("answers another account's seat cookie on a member reply as a revoked session", async () => {
    const plan = await hostedBy("user-a");
    const guestCookie = await guestSeat(plan.inviteToken, "guest_a");
    for (const cookie of [plan.cookie, guestCookie]) {
      const response = await UPDATE_RSVP(new Request(`${PLANS_URL}/${plan.planId}/invite-rsvp`, {
        method: "POST",
        headers: { cookie, ...(await accountWithHandle("guest_b")) },
        body: JSON.stringify({ inviteToken: plan.inviteToken, status: "going" }),
      }), ctx(plan.planId));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "PLAN_MEMBER_SESSION_REVOKED" });
    }
    expect(await rsvpStore().summarize(plan.planId)).toMatchObject({ counts: { going: 1 } });
  });
});

describe("private invite declines", () => {
  it("records a decline without publishing the guest or holding a crew seat", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const invite = await ownInviteToken(planId, host.memberToken);
    const publicReply = (status: string) => reply(invite, "example_guest", status);

    const going = await publicReply("going");
    expect(going.status).toBe(200);
    const { memberToken } = await going.json() as { memberToken: string };
    const decline = await UPDATE_RSVP(new Request(`${PLANS_URL}/${planId}/invite-rsvp`, {
      method: "POST",
      headers: await accountWithHandle("example_guest"),
      body: JSON.stringify({ inviteToken: invite, memberToken, status: "declined" }),
    }), ctx(planId));

    expect(decline.status).toBe(200);
    expect(await decline.json()).toEqual({
      isUpdate: true,
      summary: { counts: { going: 0, maybe: 0 }, guests: [] },
    });
    expect(await planMemberIdentity(planId, memberToken)).toBeNull();
    const replay = await publicReply("declined");
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ isUpdate: true });

    const changed = await publicReply("going");
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({
      isUpdate: true,
      summary: { counts: { going: 1, maybe: 0 }, guests: [{ displayName: "@example_guest" }] },
    });
  });
});

describe("POST /api/plans/[id]/invite-rotate", () => {
  it("rotates the token for the host, invalidating the old link", async () => {
    const host = await createPlan();
    const oldToken = await ownInviteToken(host.plan.plan.id, host.memberToken);

    const response = await ROTATE(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/invite-rotate`, {
        method: "POST",
        headers: { cookie: await readCredentialCookie("test-host") },
        body: JSON.stringify({ memberToken: host.memberToken }),
      }),
      ctx(host.plan.plan.id),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; inviteToken: string };
    expect(body.ok).toBe(true);
    expect(body.inviteToken).toMatch(/^[0-9a-f]{32}$/);
    expect(body.inviteToken).not.toBe(oldToken);

    // Old token 404s once RSVP'd against — the classic invite resolve path.
    const rsvpOnOld = await reply(oldToken, "late_guest", "going");
    expect(rsvpOnOld.status).toBe(404);

    // New token resolves fine.
    const rsvpOnNew = await reply(body.inviteToken, "ontime_guest", "going");
    expect(rsvpOnNew.status).toBe(200);
  });

  it("rejects rotation from a guest's own capability token", async () => {
    const host = await createPlan();
    const inviteResponse = await CREATE_INVITE(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/invites`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${host.memberToken}`,
          cookie: await readCredentialCookie("test-host"),
          "idempotency-key": "invite-hardening-guest-invite",
        },
        body: JSON.stringify({ expiresInMinutes: 30 }),
      }),
      ctx(host.plan.plan.id),
    );
    expect(inviteResponse.status).toBe(201);
    const collabInvite = (await inviteResponse.json()) as { token: string };
    const joined = await JOIN(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/join`, {
        method: "POST",
        headers: { ...await accountWithHandle("guest"), "idempotency-key": "invite-hardening-guest-join" },
        body: JSON.stringify({ name: "Guest", inviteToken: collabInvite.token }),
      }),
      ctx(host.plan.plan.id),
    );
    expect(joined.status).toBe(200);
    const guest = (await joined.json()) as { memberToken: string };

    const response = await ROTATE(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/invite-rotate`, {
        method: "POST",
        headers: { cookie: await readCredentialCookie("user-guest") },
        body: JSON.stringify({ memberToken: guest.memberToken }),
      }),
      ctx(host.plan.plan.id),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "Only the host can make a new link." });
  });

  it("rejects rotation with no capability token at all", async () => {
    const host = await createPlan();

    const response = await ROTATE(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/invite-rotate`, {
        method: "POST",
        body: JSON.stringify({}),
      }),
      ctx(host.plan.plan.id),
    );

    expect(response.status).toBe(403);
  });
});

describe("POST /api/invite/[token]/rsvp guest-list ceiling", () => {
  it("applies the IP rate limit before the public invite lookup", async () => {
    isLimitedMock.mockClear();
    isLimitedMock.mockResolvedValueOnce(true);

    const response = await RSVP(
      new Request("http://localhost/api/invite/not-a-real-invite/rsvp", {
        method: "POST",
        body: JSON.stringify({ status: "going" }),
      }),
      tokenCtx("not-a-real-invite"),
    );

    expect(response.status).toBe(429);
    expect(isLimitedMock).toHaveBeenCalledTimes(1);
  });

  it("turns a Going RSVP into one replay-safe canonical guest membership", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    const first = await reply(inviteToken, "priya", "going");
    expect(first.status).toBe(200);
    const firstBody = await first.json() as {
      memberToken?: string;
      role?: string;
      collaborationAuthorized?: boolean;
      isUpdate?: boolean;
    };
    // One guest capability (launch review 3.5): a Going RSVP through the
    // host's link seats a guest who may vote, propose and check in.
    expect(firstBody).toMatchObject({
      role: "guest",
      collaborationAuthorized: true,
      isUpdate: false,
    });
    expect(firstBody.memberToken).toMatch(/^[0-9a-f]{64}$/);
    expect(first.headers.get("set-cookie")).toContain("HttpOnly");
    expect(first.headers.get("set-cookie")).toContain(`Path=/api/plans/${planId}`);

    const replay = await reply(inviteToken, "priya", "going");
    expect(replay.status).toBe(200);
    const replayBody = await replay.json() as { memberToken?: string; isUpdate?: boolean };
    expect(replayBody).toMatchObject({ memberToken: firstBody.memberToken, isUpdate: true });

    const memberState = await planStore().get(planId);
    expect(memberState?.crew.map((member) => member.name)).toEqual(["@test_host", "@priya"]);
  });

  it("updates the same Going membership when the account's handle changes", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);

    const first = await reply(inviteToken, "priya", "going");
    const firstBody = await first.json() as { memberToken?: string };
    const firstIdentity = await planMemberIdentity(planId, firstBody.memberToken);
    vi.spyOn(memoryProfileStore, "getHandleByUserId").mockResolvedValueOnce("priya_patel");
    const renamed = await reply(inviteToken, "priya", "going");
    const renamedBody = await renamed.json() as { memberToken?: string };
    const renamedIdentity = await planMemberIdentity(planId, renamedBody.memberToken);

    expect(first.status).toBe(200);
    expect(renamed.status).toBe(200);
    expect(renamedBody.memberToken).toBe(firstBody.memberToken);
    expect(renamedIdentity?.memberId).toBe(firstIdentity?.memberId);
    expect((await planStore().get(planId))?.crew.map((member) => member.name)).toEqual([
      "@test_host",
      "@priya_patel",
    ]);
  });

  it("does not turn an ordinary join replay conflict into an RSVP rename", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    const joined = await planStore().join(planId, "Collaborator", {
      collaborationAuthorized: true,
      idempotencyKey: `invite-rsvp:${inviteRsvpSubmitterHash("user-priya")}`,
    });
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;

    const response = await reply(inviteToken, "priya", "going");

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "PLAN_INVITE_RSVP_FORBIDDEN", retryable: false });
    expect((await planStore().get(planId))?.crew.map((member) => member.name)).toEqual([
      "@test_host",
      "Collaborator",
    ]);
    expect(await planMemberIdentity(planId, joined.memberToken)).toMatchObject({
      role: "guest",
      collaborationAuthorized: true,
    });
  });

  it("does not claim an ordinary same-name replay before an RSVP rename", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    const idempotencyKey = `invite-rsvp:${inviteRsvpSubmitterHash("user-priya")}`;
    const joined = await planStore().join(planId, "@priya", {
      collaborationAuthorized: false,
      idempotencyKey,
    });
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;

    expect((await reply(inviteToken, "priya", "going")).status).toBe(403);
    vi.spyOn(memoryProfileStore, "getHandleByUserId").mockResolvedValueOnce("priya_patel");
    expect((await reply(inviteToken, "priya", "going")).status).toBe(403);
    expect((await planStore().get(planId))?.crew.map((member) => member.name)).toEqual([
      "@test_host",
      "@priya",
    ]);
    expect(await planMemberIdentity(planId, joined.memberToken)).toMatchObject({
      role: "guest",
      collaborationAuthorized: false,
    });
  });

  it("preserves an unavailable invite lookup as a retryable 503", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const lookup = vi.spyOn(planStoreModule, "resolvePlanIdByInviteToken")
      .mockResolvedValueOnce({ ok: false, error: "error" });

    const response = await UPDATE_RSVP(
      new Request(`${PLANS_URL}/${planId}/invite-rsvp`, {
        method: "POST",
        headers: await accountWithHandle("priya"),
        body: JSON.stringify({
          inviteToken: "temporarily-unavailable",
          status: "going",
          memberToken: host.memberToken,
        }),
      }),
      ctx(planId),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "UNAVAILABLE", retryable: true });
    lookup.mockRestore();
  });

  it("applies the IP rate limit before invite and member lookups", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    isLimitedMock.mockClear();
    isLimitedMock.mockResolvedValueOnce(true);

    const response = await UPDATE_RSVP(
      new Request(`${PLANS_URL}/${planId}/invite-rsvp`, {
        method: "POST",
        body: JSON.stringify({
          inviteToken: "not-a-real-invite",
          status: "going",
          memberToken: host.memberToken,
        }),
      }),
      ctx(planId),
    );

    expect(response.status).toBe(429);
    expect(isLimitedMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a host RSVP without creating a duplicate membership", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);

    await memoryProfileStore.createOwned("test_host", "test-host");
    const going = await UPDATE_RSVP(
      new Request(`${PLANS_URL}/${planId}/invite-rsvp`, {
        method: "POST",
        headers: signedInAs("test-host"),
        body: JSON.stringify({
          inviteToken,
          status: "going",
          memberToken: host.memberToken,
        }),
      }),
      ctx(planId),
    );

    expect(going.status).toBe(409);
    expect(await going.json()).toMatchObject({ code: "PLAN_HOST_CANNOT_RSVP" });
    expect((await planStore().get(planId))?.crew.map((member) => member.name)).toEqual(["@test_host"]);
    expect(await rsvpStore().summarize(planId)).toMatchObject({ counts: { going: 0, maybe: 0 } });
  });

  it.each(["going", "maybe"])("refuses the host account's own public invite reply of %s as a host refusal", async (status) => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    await memoryProfileStore.createOwned("test_host", "test-host");

    const response = await RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
      method: "POST",
      headers: signedInAs("test-host"),
      body: JSON.stringify({ status }),
    }), tokenCtx(inviteToken));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "PLAN_HOST_CANNOT_RSVP", retryable: false });
    expect((await planStore().get(planId))?.crew.map((member) => member.name)).toEqual(["@test_host"]);
    expect(await rsvpStore().summarize(planId)).toMatchObject({ counts: { going: 0, maybe: 0 } });
  });

  it("lets a guest capability update only its own linked RSVP", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    const joined = await reply(inviteToken, "priya", "going");
    const joinedBody = await joined.json() as { memberToken: string };
    const cookie = joined.headers.get("set-cookie")?.split(";")[0];
    expect(cookie).toBeTruthy();

    const refused = await UPDATE_RSVP(
      new Request(`${PLANS_URL}/${planId}/invite-rsvp`, {
        method: "POST",
        headers: { cookie: cookie!, ...(await accountWithHandle("other_guest")) },
        body: JSON.stringify({ inviteToken, status: "maybe" }),
      }),
      ctx(planId),
    );
    expect(refused.status).toBe(403);
    expect(await planMemberIdentity(planId, joinedBody.memberToken)).toMatchObject({ role: "guest" });
    expect(await rsvpStore().summarize(planId)).toMatchObject({ counts: { going: 1, maybe: 0 } });

    const updated = await UPDATE_RSVP(
      new Request(`${PLANS_URL}/${planId}/invite-rsvp`, {
        method: "POST",
        headers: { cookie: cookie!, ...(await accountWithHandle("priya")) },
        body: JSON.stringify({ inviteToken, status: "maybe" }),
      }),
      ctx(planId),
    );
    expect(updated.status).toBe(200);
    expect(await planMemberIdentity(planId, joinedBody.memberToken)).toBeNull();
    expect(await rsvpStore().summarize(planId)).toMatchObject({ counts: { going: 0, maybe: 1 } });
  });

  it("keeps a Maybe RSVP outside membership and revokes membership when Going changes to Maybe", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    const rsvp = (status: "going" | "maybe") => reply(inviteToken, "priya", status);

    const going = await rsvp("going");
    expect(going.status).toBe(200);
    const goingBody = await going.json() as { memberToken: string };
    expect(await planMemberIdentity(planId, goingBody.memberToken)).toMatchObject({ role: "guest" });

    const maybe = await rsvp("maybe");
    expect(maybe.status).toBe(200);
    expect(await maybe.json()).not.toHaveProperty("memberToken");
    expect(await planMemberIdentity(planId, goingBody.memberToken)).toBeNull();
    expect((await planStore().get(planId))?.crew.map((member) => member.name)).toEqual(["@test_host"]);
  });

  it("refuses Going atomically when canonical crew is full while Maybe still lands", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    for (let i = 0; i < 19; i++) {
      const response = await reply(inviteToken, `crew_${i}`, "going");
      expect(response.status).toBe(200);
    }

    const rejected = await reply(inviteToken, "full_guest", "going");
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toMatchObject({ code: "PLAN_CREW_FULL" });
    expect(await rsvpStore().summarize(planId)).toMatchObject({ counts: { going: 19, maybe: 0 } });

    const maybe = await reply(inviteToken, "full_guest", "maybe");
    expect(maybe.status).toBe(200);
    expect(await rsvpStore().summarize(planId)).toMatchObject({ counts: { going: 19, maybe: 1 } });

    const stillRejected = await reply(inviteToken, "full_guest", "going");
    expect(stillRejected.status).toBe(409);
    expect(await rsvpStore().summarize(planId)).toMatchObject({ counts: { going: 19, maybe: 1 } });
  });

  it("host removal revokes the linked membership and a fresh Going RSVP can rejoin safely", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    const joined = await reply(inviteToken, "priya", "going");
    const joinedBody = await joined.json() as {
      memberToken: string;
      summary: { guests: Array<{ id: string; displayName: string }> };
    };
    const rsvpId = joinedBody.summary.guests.find((guest) => guest.displayName === "@priya")?.id;
    expect(rsvpId).toBeTruthy();

    const removed = await REMOVE_RSVP(
      new Request(`${PLANS_URL}/${planId}/invite-rsvp`, {
        method: "DELETE",
        headers: signedInAs("test-host"),
        body: JSON.stringify({ rsvpId, memberToken: host.memberToken }),
      }),
      ctx(planId),
    );
    expect(removed.status).toBe(200);
    expect(await planMemberIdentity(planId, joinedBody.memberToken)).toBeNull();
    expect((await planStore().get(planId))?.crew.map((member) => member.name)).toEqual(["@test_host"]);

    const rejoined = await reply(inviteToken, "priya", "going");
    expect(rejoined.status).toBe(200);
    const rejoinedBody = await rejoined.json() as { memberToken: string; isUpdate: boolean };
    expect(rejoinedBody).toMatchObject({ memberToken: joinedBody.memberToken, isUpdate: false });
    expect((await planStore().get(planId))?.crew.map((member) => member.name)).toEqual(["@test_host", "@priya"]);
  });

  it("refuses a brand-new guest once the plan is at the RSVP ceiling, but still allows an existing guest to update", async () => {
    const host = await createPlan();
    const inviteToken = await ownInviteToken(host.plan.plan.id, host.memberToken);

    for (let i = 0; i < RSVP_PLAN_CEILING; i++) {
      const res = await reply(inviteToken, `guest_${i}`, "maybe");
      expect(res.status).toBe(200);
    }

    const overflow = await reply(inviteToken, "overflow_guest", "maybe");
    expect(overflow.status).toBe(409);
    expect(await overflow.json()).toMatchObject({ error: "This guest list is full." });

    const existingUpdates = await reply(inviteToken, "guest_0", "maybe");
    expect(existingUpdates.status).toBe(200);
  }, 20_000);
});

describe("guest-list display truncation", () => {
  it("caps the displayed guest list while counts stay honest", async () => {
    const host = await createPlan();
    const inviteToken = await ownInviteToken(host.plan.plan.id, host.memberToken);

    const total = GUEST_LIST_DISPLAY_CAP + 7;
    for (let i = 0; i < total; i++) {
      await reply(inviteToken, `guest_${i}`, "maybe");
    }

    const summary = await rsvpStore().summarize(host.plan.plan.id);
    expect(summary.guests.length).toBe(GUEST_LIST_DISPLAY_CAP);
    expect(summary.counts.maybe).toBe(total);
    expect(summary.counts.going + summary.counts.maybe - summary.guests.length).toBe(total - GUEST_LIST_DISPLAY_CAP);
  }, 20_000);
});

describe("public invite writes with generated bodies", () => {
  const nonObject = fc.oneof(
    fc.constant(null), fc.boolean(), fc.integer(), fc.string(), fc.array(fc.jsonValue(), { maxLength: 5 }),
  );
  const writes = { rsvp: RSVP, reactions: REACT };

  it.each(Object.keys(writes) as Array<keyof typeof writes>)(
    "rejects non-object JSON on the invite %s route with the public error envelope",
    async (path) => {
      const host = await createPlan();
      const inviteToken = await ownInviteToken(host.plan.plan.id, host.memberToken);
      await fc.assert(fc.asyncProperty(nonObject, async (body) => {
        const response = await writes[path](new Request(`http://localhost/api/invite/${inviteToken}/${path}`, {
          method: "POST",
          body: JSON.stringify(body),
        }), tokenCtx(inviteToken));
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ code: "MALFORMED_REQUEST", retryable: false });
      }), { seed: 20261203, numRuns: 100, examples: [[null], [[]]] });
    },
  );

  it("rejects generated RSVP statuses without adding guests, then saves a valid RSVP", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    const headers = await accountWithHandle("guest");
    const reply = (status: unknown) => RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ displayName: "Guest", submitterId: "generated-status-device", status }),
    }), tokenCtx(inviteToken));

    await fc.assert(fc.asyncProperty(fc.jsonValue(), async (status) => {
      fc.pre(status !== "going" && status !== "maybe" && status !== "declined");
      expect((await reply(status)).status).toBe(400);
    }), { seed: 20261203, numRuns: 100 });
    expect((await rsvpStore().summarize(planId)).guests).toEqual([]);

    expect((await reply("going")).status).toBe(200);
    expect((await rsvpStore().summarize(planId)).guests).toEqual([
      expect.objectContaining({ displayName: "@guest", status: "going" }),
    ]);
  });
});


describe("a reply with just a first name", () => {
  function guestReply(inviteToken: string, body: Record<string, unknown>, cookie?: string, headers: Record<string, string> = {}) {
    return RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
      method: "POST",
      headers: { ...headers, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }), tokenCtx(inviteToken));
  }
  const names = async (planId: string) => (await rsvpStore().summarize(planId)).guests.map(({ displayName, status }) => ({ displayName, status }));

  it("saves one editable name and grants no Plan session", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);

    const going = await guestReply(inviteToken, { status: "going", name: " @Priya " });
    expect(going.status).toBe(200);
    const body = await going.json() as Record<string, unknown>;
    expect(body).toMatchObject({ isUpdate: false, summary: { counts: { going: 1 } } });
    for (const key of ["memberToken", "role", "collaborationAuthorized"]) expect(body).not.toHaveProperty(key);
    const setCookie = going.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/^pubmax_guest=[0-9a-f]{32}; Path=\/api; HttpOnly; SameSite=Lax;/);
    expect(setCookie).not.toContain("pubmax_plan_member");
    expect(await names(planId)).toEqual([{ displayName: "Priya", status: "going" }]);

    const changed = await guestReply(inviteToken, { status: "maybe", name: "Pri" }, setCookie.split(";")[0]);
    expect(await changed.json()).toMatchObject({ isUpdate: true });
    expect(await names(planId)).toEqual([{ displayName: "Pri", status: "maybe" }]);
    expect((await planStore().get(planId))?.crew).toHaveLength(1);
  });

  it("moves the reply to the account that signs in on the same browser", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    const first = await guestReply(inviteToken, { status: "going", name: "Priya" });
    const cookie = first.headers.get("set-cookie")!.split(";")[0]!;

    const account = await guestReply(inviteToken, { status: "going" }, cookie, await accountWithHandle("priya"));
    const body = await account.json() as Record<string, unknown>;
    expect(body).toMatchObject({ isUpdate: true, summary: { counts: { going: 1 } }, role: "guest" });
    expect(body).not.toHaveProperty("crewCommitted");
    expect(await names(planId)).toEqual([{ displayName: "@priya", status: "going" }]);
    expect((await planStore().get(planId))?.crew).toHaveLength(2);
  });

  it("keeps the guest reply when the host's account is refused on the same browser", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    const first = await guestReply(inviteToken, { status: "going", name: "Priya" });
    await memoryProfileStore.createOwned("test_host", "test-host");
    const refused = await guestReply(inviteToken, { status: "going" }, first.headers.get("set-cookie")!.split(";")[0], signedInAs("test-host"));
    expect(await refused.json()).toMatchObject({ code: "PLAN_HOST_CANNOT_RSVP" });
    expect(await names(planId)).toEqual([{ displayName: "Priya", status: "going" }]);
  });

  it("refuses a blank name, and a signed-out reply with no name", async () => {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    const inviteToken = await ownInviteToken(planId, host.memberToken);
    for (const name of ["", " @ ", "\u200B", 7, null]) {
      const response = await guestReply(inviteToken, { status: "going", name });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "GUEST_NAME_REQUIRED" });
    }
    expect((await guestReply(inviteToken, { status: "going" })).status).toBe(401);
    expect(await names(planId)).toEqual([]);
  });
});

it("requires an account with a handle for reaction writes and personal reads", async () => {
  const host = await createPlan();
  const token = await ownInviteToken(host.plan.plan.id, host.memberToken);
  const url = `http://localhost/api/invite/${token}/reactions`;
  const post = (headers: Record<string, string>, submitterId: string) => REACT(new Request(url, {
    method: "POST", headers, body: JSON.stringify({ reaction: "cheers", submitterId }),
  }), tokenCtx(token));
  const get = (headers: Record<string, string>) => READ_REACTIONS(new Request(url, { headers }), tokenCtx(token));
  expect((await post({}, "device")).status).toBe(401);
  expect((await get({})).status).toBe(401);
  expect((await post(signedInAs("no-handle"), "device")).status).toBe(403);
  expect((await get(signedInAs("no-handle"))).status).toBe(403);
  const alice = await accountWithHandle("reaction_alice");
  const bob = await accountWithHandle("reaction_bob");
  expect((await post(alice, "first-device")).status).toBe(200);
  expect((await (await get(alice)).json()).summary.mine).toContain("cheers");
  expect((await (await get(bob)).json()).summary.mine).not.toContain("cheers");
  expect((await post(alice, "second-device")).status).toBe(200);
  expect((await (await get(alice)).json()).summary.mine).not.toContain("cheers");
});
