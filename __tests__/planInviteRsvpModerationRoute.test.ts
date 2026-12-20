import { beforeEach, describe, expect, it, vi } from "vitest";

// Host RSVP removal lives under /api/plans/[id]/invite-rsvp so the path-scoped
// HttpOnly member cookie can authorize after a hard /invite/[token] open.

vi.mock("server-only", () => ({}));
vi.mock("@/lib/planInviteRsvpAccount.server", async (original) => (await import("./helpers/inviteRsvpAccount")).signedInPlanSaves(await original<typeof import("@/lib/planInviteRsvpAccount.server")>()));
const pushSend = vi.hoisted(() => vi.fn<import("@/lib/pushProvider").PushProvider["send"]>(async (tokens) =>
  tokens.map((token) => ({ token, status: "sent" as const })),
));
vi.mock("@/lib/pushProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/pushProvider")>()),
  selectPushProvider: () => ({ send: pushSend }),
}));
const scheduled = vi.hoisted(() => [] as Array<Promise<unknown>>);
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: Promise<unknown>) => scheduled.push(task),
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
// The Supabase store answers an outage as { ok: false } from the Result read
// and as null from the plain one, so a down member store looks like this.
const memberStore = vi.hoisted(() => ({ down: false }));
vi.mock("@/lib/planStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planStore")>();
  return {
    ...actual,
    planMemberIdentity: async (...args: Parameters<typeof actual.planMemberIdentity>) => memberStore.down ? null : actual.planMemberIdentity(...args),
    planMemberIdentityResult: async (...args: Parameters<typeof actual.planMemberIdentityResult>) => memberStore.down ? { ok: false as const } : actual.planMemberIdentityResult(...args),
  };
});
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => false };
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
import { POST as RSVP } from "@/app/api/invite/[token]/rsvp/route";
import { GET as GET_REACTIONS, POST as TOGGLE_REACTION } from "@/app/api/invite/[token]/reactions/route";
import { DELETE as REMOVE_RSVP, POST as UPDATE_RSVP } from "@/app/api/plans/[id]/invite-rsvp/route";
import { memoryPushTokenStore, __resetMemoryPushTokens } from "@/lib/pushTokenStore";
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";
import { __resetPlanCollaboration } from "@/lib/planCollaborationStore";
import { __resetMemoryPlans, __setMemoryPlanOwnerUserId } from "@/lib/planStore";
import { __resetMemoryRsvps, __resetMemoryReactions, rsvpStore } from "@/lib/planInviteRsvpStore";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import { readCredentialCookie } from "./helpers/planSeatAccount";
import { accountWithHandle, AUTH_UNAVAILABLE_HEADERS, signedInAs } from "./helpers/inviteRsvpAccount";

const PLANS_URL = "http://localhost/api/plans";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const tokenCtx = (token: string) => ({ params: Promise.resolve({ token }) });
const route = [{ venueId: "venue-1f5ygjb" }, { venueId: "venue-xjf3n0" }, { venueId: "venue-3h52h" }];

beforeEach(() => {
  scheduled.length = 0;
  pushSend.mockClear();
  __resetMemoryPushTokens();
  __resetMemoryPlans();
  __resetMemoryRsvps();
  __resetMemoryReactions();
  __resetPlanCollaboration();
  __resetMemoryProfiles();
  vi.restoreAllMocks();
  memberStore.down = false;
});

async function createPlan() {
  const startTime = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const response = await CREATE(new Request(PLANS_URL, {
    method: "POST",
    headers: { "idempotency-key": `rsvp-mod-host-${crypto.randomUUID()}` },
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

async function submitRsvp(token: string, handle: string) {
  const response = await RSVP(
    new Request(`http://localhost/api/invite/${token}/rsvp`, {
      method: "POST",
      headers: await accountWithHandle(handle),
      body: JSON.stringify({ status: "going" }),
    }),
    tokenCtx(token),
  );
  const body = (await response.json()) as { summary: { guests: Array<{ id: string; displayName: string }> } };
  const guest = body.summary.guests.find((candidate) => candidate.displayName === `@${handle}`);
  expect(guest).toBeDefined();
  return guest!.id;
}

/** The account that saved every Plan here (`signedInPlanSaves`). */
const hostAccount = () => signedInAs("test-host");

describe("DELETE /api/plans/[id]/invite-rsvp", () => {
  it("rejects oversized invite writes", async () => {
    const host = await createPlan();
    const id = host.plan.plan.id;
    const token = await ownInviteToken(id, host.memberToken);
    const body = JSON.stringify({ displayName: "x".repeat(65536) });
    for (const handler of [RSVP, TOGGLE_REACTION]) {
      expect((await handler(new Request(`http://localhost/api/invite/${token}/rsvp`, { method: "POST", body }), tokenCtx(token))).status).toBe(413);
    }
    for (const [method, handler] of [["POST", UPDATE_RSVP], ["DELETE", REMOVE_RSVP]] as const) {
      expect((await handler(new Request(`${PLANS_URL}/${id}/invite-rsvp`, { method, body }), ctx(id))).status).toBe(413);
    }
  });
  it("removes a guest RSVP for the host's real capability token", async () => {
    const host = await createPlan();
    const inviteToken = await ownInviteToken(host.plan.plan.id, host.memberToken);
    const rsvpId = await submitRsvp(inviteToken, "priya");

    const response = await REMOVE_RSVP(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/invite-rsvp`, {
        method: "DELETE",
        headers: hostAccount(),
        body: JSON.stringify({ rsvpId, memberToken: host.memberToken }),
      }),
      ctx(host.plan.plan.id),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
  });

  it("answers a member store outage as a retryable 503, not a refusal", async () => {
    const host = await createPlan();
    const inviteToken = await ownInviteToken(host.plan.plan.id, host.memberToken);
    const rsvpId = await submitRsvp(inviteToken, "outage_guest");
    memberStore.down = true;

    const response = await REMOVE_RSVP(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/invite-rsvp`, {
        method: "DELETE",
        headers: hostAccount(),
        body: JSON.stringify({ rsvpId, memberToken: host.memberToken }),
      }),
      ctx(host.plan.plan.id),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "PLAN_INVITE_RSVP_UNAVAILABLE", retryable: true });
  });

  it("authorizes the host via the path-scoped HttpOnly member cookie", async () => {
    const host = await createPlan();
    const inviteToken = await ownInviteToken(host.plan.plan.id, host.memberToken);
    const rsvpId = await submitRsvp(inviteToken, "cookie_guest");

    const response = await REMOVE_RSVP(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/invite-rsvp`, {
        method: "DELETE",
        headers: {
          cookie: `pubmax_plan_member_${host.plan.plan.id}=${encodeURIComponent(host.memberToken)}`,
          ...hostAccount(),
        },
        body: JSON.stringify({ rsvpId }),
      }),
      ctx(host.plan.plan.id),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
  });

  it("rejects removal from a guest's own capability token", async () => {
    const host = await createPlan();
    const inviteToken = await ownInviteToken(host.plan.plan.id, host.memberToken);
    const rsvpId = await submitRsvp(inviteToken, "priya");

    // Open join is closed. Mint a one-use collaboration invite for the guest.
    const inviteResponse = await CREATE_INVITE(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/invites`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${host.memberToken}`,
          cookie: await readCredentialCookie("test-host"),
          "idempotency-key": "rsvp-mod-guest-invite",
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
        headers: { "idempotency-key": "rsvp-mod-guest-join", ...await accountWithHandle("guest") },
        body: JSON.stringify({ name: "Guest", inviteToken: collabInvite.token }),
      }),
      ctx(host.plan.plan.id),
    );
    expect(joined.status).toBe(200);
    const guest = (await joined.json()) as { memberToken: string };

    const response = await REMOVE_RSVP(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/invite-rsvp`, {
        method: "DELETE",
        headers: await accountWithHandle("guest"),
        body: JSON.stringify({ rsvpId, memberToken: guest.memberToken }),
      }),
      ctx(host.plan.plan.id),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "Only the host can remove an RSVP." });
  });

  it("rejects removal with no capability token at all", async () => {
    const host = await createPlan();
    const inviteToken = await ownInviteToken(host.plan.plan.id, host.memberToken);
    const rsvpId = await submitRsvp(inviteToken, "priya");

    const response = await REMOVE_RSVP(
      new Request(`${PLANS_URL}/${host.plan.plan.id}/invite-rsvp`, {
        method: "DELETE",
        headers: hostAccount(),
        body: JSON.stringify({ rsvpId }),
      }),
      ctx(host.plan.plan.id),
    );

    expect(response.status).toBe(403);
  });
});

describe("POST /api/invite/[token]/rsvp", () => {
  it("pushes the host only when a reply becomes Going", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const host = await createPlan();
      const id = host.plan.plan.id;
      expect(__setMemoryPlanOwnerUserId(id, "test-host")).toBe(true);
      const token = await ownInviteToken(id, host.memberToken);
      const subscription = (name: string) => encodeWebPushSubscription({
        endpoint: `https://updates.push.services.mozilla.com/wpush/v2/${name}`,
        expirationTime: null,
        keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
      })!;
      const hostPush = subscription("host");
      await memoryPushTokenStore.writePlanOwner(
        { token: hostPush, platform: "web" }, "test-host", 1, undefined, undefined, 0,
      );
      await memoryPushTokenStore.writePlanOwner(
        { token: subscription("other"), platform: "web" }, "other-account", 1, undefined, undefined, 0,
      );
      const body = (status: string) => JSON.stringify({
        status, submitterId: "same-guest", displayName: "Priya", inviteToken: token,
      });
      const account = await accountWithHandle("priya");
      const reply = async (status: string) => {
        expect((await RSVP(new Request(`http://localhost/api/invite/${token}/rsvp`, {
          method: "POST", headers: account, body: body(status),
        }), tokenCtx(token))).status).toBe(200);
      };
      const pushes = async () => {
        await Promise.all(scheduled);
        return pushSend.mock.calls.length;
      };
      const afterPushWindow = () => vi.setSystemTime(Date.now() + 3 * 60_000 + 1);

      await reply("maybe");
      await reply("declined");
      expect(await pushes()).toBe(0);

      const going = await RSVP(new Request(`http://localhost/api/invite/${token}/rsvp`, {
        method: "POST", headers: account, body: body("going"),
      }), tokenCtx(token));
      expect(going.status).toBe(200);
      const { memberToken } = await going.json() as { memberToken: string };
      expect(await pushes()).toBe(1);

      afterPushWindow();
      for (const status of ["going", "maybe"]) {
        const updated = await UPDATE_RSVP(new Request(`${PLANS_URL}/${id}/invite-rsvp`, {
          method: "POST", headers: account, body: JSON.stringify({ status, inviteToken: token, memberToken }),
        }), ctx(id));
        expect(updated.status).toBe(200);
      }
      expect(await pushes()).toBe(1);

      await reply("going");
      expect(await pushes()).toBe(2);
      afterPushWindow();
      await reply("declined");
      await reply("declined");
      expect(await pushes()).toBe(2);
      for (const [targets, payload] of pushSend.mock.calls) {
        expect(targets).toEqual([hostPush]);
        expect(payload).toMatchObject({ data: { kind: "host_rsvp", url: `/plan/${id}` } });
      }

      const hostRead = await GET_PLAN(new Request(`${PLANS_URL}/${id}`, {
        headers: { "x-plan-seat": host.memberToken, ...signedInAs("test-host"), cookie: await readCredentialCookie("test-host") },
      }), ctx(id));
      expect(hostRead.status).toBe(200);
      expect((await hostRead.json()).crew.map((member: { name: string }) => member.name)).toEqual(["@test_host"]);
      const revokedRead = await GET_PLAN(new Request(`${PLANS_URL}/${id}`, {
        headers: { authorization: `Bearer ${memberToken}` },
      }), ctx(id));
      expect(await revokedRead.json()).not.toHaveProperty("crew");
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a missing reply status for a signed-in account", async () => {
    const host = await createPlan();
    const inviteToken = await ownInviteToken(host.plan.plan.id, host.memberToken);
    const response = await RSVP(
      new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
        method: "POST",
        headers: await accountWithHandle("sam"),
        body: JSON.stringify({}),
      }),
      tokenCtx(inviteToken),
    );
    expect(response.status).toBe(400);
  });

  it("404s an unknown invite token", async () => {
    const response = await RSVP(
      new Request("http://localhost/api/invite/0123456789abcdef0123456789abcdef/rsvp", {
        method: "POST",
        headers: await accountWithHandle("sam_guest"),
        body: JSON.stringify({ status: "going" }),
      }),
      tokenCtx("0123456789abcdef0123456789abcdef"),
    );
    expect(response.status).toBe(404);
  });
});

describe("an invite reply belongs to an account with a handle", () => {
  async function invite() {
    const host = await createPlan();
    const planId = host.plan.plan.id;
    return { host, planId, inviteToken: await ownInviteToken(planId, host.memberToken) };
  }

  function publicReply(inviteToken: string, headers: Record<string, string>, body: Record<string, unknown>) {
    return RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }), tokenCtx(inviteToken));
  }

  function memberReply(planId: string, headers: Record<string, string>, body: Record<string, unknown>) {
    return UPDATE_RSVP(new Request(`${PLANS_URL}/${planId}/invite-rsvp`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }), ctx(planId));
  }

  it("refuses a reply with no account, from a device id alone", async () => {
    const { planId, inviteToken } = await invite();
    const response = await publicReply(inviteToken, {}, {
      displayName: "Priya",
      status: "going",
      submitterId: "device-priya",
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "UNAUTHENTICATED" });
    expect(await rsvpStore().summarize(planId)).toEqual({ counts: { going: 0, maybe: 0 }, guests: [] });
  });

  it("asks an account with no handle to choose one", async () => {
    const { planId, inviteToken } = await invite();
    const response = await publicReply(inviteToken, signedInAs("user-no-handle"), { status: "going" });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "HANDLE_REQUIRED" });
    expect(await rsvpStore().summarize(planId)).toMatchObject({ counts: { going: 0, maybe: 0 } });
  });

  it("fails closed and retryable when the handle lookup fails", async () => {
    const { planId, inviteToken } = await invite();
    const headers = await accountWithHandle("priya");
    vi.spyOn(memoryProfileStore, "getHandleByUserId").mockRejectedValueOnce(new Error("profile store unavailable"));
    const response = await publicReply(inviteToken, headers, { status: "going", displayName: "Priya" });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ retryable: true });
    expect(await rsvpStore().summarize(planId)).toMatchObject({ counts: { going: 0, maybe: 0 } });
  });

  it("fails retryable when the sign-in check cannot answer", async () => {
    const { inviteToken } = await invite();
    const response = await publicReply(inviteToken, AUTH_UNAVAILABLE_HEADERS, { status: "going" });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "AUTH_UNAVAILABLE", retryable: true });
  });

  it("keys the reply to the account and names it by the handle, whatever the body claims", async () => {
    const { planId, inviteToken } = await invite();
    const priya = await accountWithHandle("priya");

    const first = await publicReply(inviteToken, priya, {
      status: "going",
      displayName: "Somebody Else",
      submitterId: "device-one",
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      isUpdate: false,
      summary: { counts: { going: 1, maybe: 0 }, guests: [{ displayName: "@priya", status: "going" }] },
    });

    const again = await publicReply(inviteToken, priya, {
      status: "maybe",
      displayName: "Another Name",
      submitterId: "device-two",
    });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({
      isUpdate: true,
      summary: { counts: { going: 0, maybe: 1 }, guests: [{ displayName: "@priya", status: "maybe" }] },
    });

    const sam = await publicReply(inviteToken, await accountWithHandle("sam_guest"), {
      status: "going",
      submitterId: "device-one",
    });
    expect(sam.status).toBe(200);
    expect(await sam.json()).toMatchObject({ isUpdate: false });
    const summary = await rsvpStore().summarize(planId);
    expect(summary.counts).toEqual({ going: 1, maybe: 1 });
    expect(summary.guests.map((guest) => guest.displayName).sort()).toEqual(["@priya", "@sam_guest"]);
  });

  it("refuses a member-bound reply with no account or no handle", async () => {
    const { planId, inviteToken } = await invite();
    const priya = await accountWithHandle("priya");
    const going = await publicReply(inviteToken, priya, { status: "going" });
    const cookie = going.headers.get("set-cookie")?.split(";")[0];
    expect(cookie).toBeTruthy();

    const anonymous = await memberReply(planId, { cookie: cookie! }, {
      inviteToken,
      status: "maybe",
      displayName: "Priya",
      submitterId: "device-priya",
    });
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toMatchObject({ code: "UNAUTHENTICATED" });

    const noHandle = await memberReply(planId, { cookie: cookie!, ...signedInAs("user-no-handle") }, {
      inviteToken,
      status: "maybe",
    });
    expect(noHandle.status).toBe(403);
    expect(await noHandle.json()).toMatchObject({ code: "HANDLE_REQUIRED" });

    vi.spyOn(memoryProfileStore, "getHandleByUserId").mockRejectedValueOnce(new Error("profile store unavailable"));
    const lookupDown = await memberReply(planId, { cookie: cookie!, ...priya }, { inviteToken, status: "maybe" });
    expect(lookupDown.status).toBe(503);
    expect(await lookupDown.json()).toMatchObject({ retryable: true });

    expect(await rsvpStore().summarize(planId)).toMatchObject({ counts: { going: 1, maybe: 0 } });
  });

  it("updates the account's own reply through the member cookie, beside the account's bearer", async () => {
    const { planId, inviteToken } = await invite();
    const priya = await accountWithHandle("priya");
    const going = await publicReply(inviteToken, priya, { status: "going" });
    const cookie = going.headers.get("set-cookie")?.split(";")[0];

    const maybe = await memberReply(planId, {
      cookie: cookie!,
      authorization: "Bearer an-account-access-token",
      ...priya,
    }, { inviteToken, status: "maybe", displayName: "Somebody Else", submitterId: "device-other" });

    expect(maybe.status).toBe(200);
    expect(await maybe.json()).toMatchObject({
      isUpdate: true,
      summary: { counts: { going: 0, maybe: 1 }, guests: [{ displayName: "@priya", status: "maybe" }] },
    });
  });

  it("refuses another account's reply through a member cookie it does not own", async () => {
    const { planId, inviteToken } = await invite();
    const going = await publicReply(inviteToken, await accountWithHandle("priya"), { status: "going" });
    const cookie = going.headers.get("set-cookie")?.split(";")[0];

    const sam = await memberReply(planId, { cookie: cookie!, ...(await accountWithHandle("sam_guest")) }, {
      inviteToken,
      status: "maybe",
    });
    expect(sam.status).toBe(403);
    expect(await sam.json()).toMatchObject({ code: "PLAN_MEMBER_SESSION_REVOKED" });
    expect(await rsvpStore().summarize(planId)).toMatchObject({
      counts: { going: 1, maybe: 0 },
      guests: [{ displayName: "@priya", status: "going" }],
    });
  });
});

describe("invite reactions hydrate + toggle", () => {
  it("GET returns mine for the asking device after a toggle", async () => {
    const host = await createPlan();
    const inviteToken = await ownInviteToken(host.plan.plan.id, host.memberToken);
    const account = await accountWithHandle("reaction_guest");

    const toggle = await TOGGLE_REACTION(
      new Request(`http://localhost/api/invite/${inviteToken}/reactions`, {
        method: "POST",
        headers: account,
        body: JSON.stringify({ reaction: "cheers", submitterId: "device-hydrate" }),
      }),
      tokenCtx(inviteToken),
    );
    expect(toggle.status).toBe(200);

    const hydrate = await GET_REACTIONS(
      new Request(`http://localhost/api/invite/${inviteToken}/reactions?submitterId=device-hydrate`, { headers: account }),
      tokenCtx(inviteToken),
    );
    expect(hydrate.status).toBe(200);
    const body = (await hydrate.json()) as { summary: { mine: string[]; counts: Record<string, number> } };
    expect(body.summary.mine).toContain("cheers");
    expect(body.summary.counts.cheers).toBe(1);
  });
});
