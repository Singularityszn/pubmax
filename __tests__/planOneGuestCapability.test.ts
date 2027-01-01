// ONE GUEST CAPABILITY (launch review 2026-10-30, section 3 item 5).
//
// "My mates on WhatsApp can't vote." The host's classic invite link used to
// seat a guest who could not vote, propose, add a need or check in, while only
// a one-use private invite could. The classic link IS the capability the host
// chose to share, so a guest seated through it (a join on /plan/[id] with the
// #invite= hash, or a Going RSVP on /invite/[token]) now collaborates. The
// host alone keeps: saving route changes, deciding proposals, rotating the
// link, removing RSVPs and completing the night. A bare plan id still joins
// nobody, and a rotated link still lets nobody new in.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/planStore", async (original) => (await import("./helpers/planSeatAccount")).seatsActForTheirHolder(await original<typeof import("@/lib/planStore")>()));
vi.mock("@/lib/planSeatAccount.server", async (original) => (await import("./helpers/planSeatAccount")).seatsDoEverything(await original<typeof import("@/lib/planSeatAccount.server")>()));
vi.mock("@/lib/planInviteRsvpAccount.server", async (original) => (await import("./helpers/inviteRsvpAccount")).signedInPlanSaves(await original<typeof import("@/lib/planInviteRsvpAccount.server")>()));
vi.mock("@/lib/storeBackend", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storeBackend")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/opsFreeze", () => ({ socialFreezeResponse: () => null }));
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
import { GET, PATCH } from "@/app/api/plans/[id]/route";
import { POST as JOIN } from "@/app/api/plans/[id]/join/route";
import { POST as ACTION } from "@/app/api/plans/[id]/actions/route";
import { POST as ADD_CONSTRAINT } from "@/app/api/plans/[id]/constraints/route";
import { POST as CREATE_PROPOSAL } from "@/app/api/plans/[id]/proposals/route";
import { POST as DECIDE } from "@/app/api/plans/[id]/proposals/[proposalId]/decision/route";
import { POST as VOTE } from "@/app/api/plans/[id]/proposals/[proposalId]/votes/route";
import { POST as REDEEM } from "@/app/api/plans/[id]/invites/redeem/route";
import { POST as ROTATE } from "@/app/api/plans/[id]/invite-rotate/route";
import { POST as MEMBER_RSVP, DELETE as REMOVE_RSVP } from "@/app/api/plans/[id]/invite-rsvp/route";
import { POST as PUBLIC_RSVP } from "@/app/api/invite/[token]/rsvp/route";
import { __resetPlanCollaboration } from "@/lib/planCollaborationStore";
import { __resetMemoryRsvps } from "@/lib/planInviteRsvpStore";
import { memoryTimePolls } from "@/lib/planMemory.server";
import { __resetMemoryPlans, memoryPlanStore, planMemberIdentity } from "@/lib/planStore";
import { __resetMemoryProfiles } from "@/lib/profileStore";
import { accountWithHandle } from "./helpers/inviteRsvpAccount";

const URL = "http://localhost/api/plans";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const proposalCtx = (id: string, proposalId: string) => ({ params: Promise.resolve({ id, proposalId }) });
const tokenCtx = (token: string) => ({ params: Promise.resolve({ token }) });
const route = [{ venueId: "venue-1f5ygjb" }, { venueId: "venue-xjf3n0" }, { venueId: "venue-3h52h" }];

beforeEach(() => {
  __resetMemoryPlans();
  __resetPlanCollaboration();
  __resetMemoryRsvps();
  __resetMemoryProfiles();
});

async function hostWithClassicLink() {
  const startTime = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const created = await CREATE(new Request(URL, {
    method: "POST",
    headers: { "idempotency-key": `one-capability-host-${crypto.randomUUID()}` },
    body: JSON.stringify({ startTime, creatorName: "Host", stops: route }),
  }));
  const host = await created.json() as { plan: { plan: { id: string } }; memberToken: string };
  const planId = host.plan.plan.id;
  const projection = await GET(new Request(`${URL}/${planId}`, {
    headers: { authorization: `Bearer ${host.memberToken}` },
  }), ctx(planId));
  const { inviteToken } = await projection.json() as { inviteToken: string };
  expect(inviteToken).toMatch(/^[0-9a-f]{32}$/);
  return { planId, hostToken: host.memberToken, inviteToken };
}

async function classicJoin(planId: string, inviteToken: string | undefined, name = "Priya") {
  return JOIN(new Request(`${URL}/${planId}/join`, {
    method: "POST",
    headers: { ...await accountWithHandle(`guest_${name.toLowerCase()}`), "idempotency-key": `one-capability-join-${crypto.randomUUID()}` },
    body: JSON.stringify({ name, ...(inviteToken === undefined ? {} : { inviteToken }) }),
  }), ctx(planId));
}

async function guestProposal(planId: string, guestToken: string) {
  const response = await CREATE_PROPOSAL(new Request(`${URL}/${planId}/proposals`, {
    method: "POST",
    headers: { authorization: `Bearer ${guestToken}`, "idempotency-key": `one-capability-proposal-${crypto.randomUUID()}` },
    body: JSON.stringify({ reason: "Swap the order", expectedRouteRevision: 1, stops: route, resolvedConstraintIds: [] }),
  }), ctx(planId));
  expect(response.status).toBe(201);
  return (await response.json() as { proposal: { id: string } }).proposal.id;
}

describe("one guest capability through the host's classic link", () => {
  it.each(["rsvp-first", "join-first"] as const)("keeps one account seat when %s", async (order) => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const headers = await accountWithHandle("one_seat_guest");
    const reply = () => PUBLIC_RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
      method: "POST", headers, body: JSON.stringify({ status: "going" }),
    }), tokenCtx(inviteToken));
    const join = () => JOIN(new Request(`${URL}/${planId}/join`, {
      method: "POST", headers: { ...headers, "idempotency-key": `one-seat-${crypto.randomUUID()}` },
      body: JSON.stringify({ inviteToken }),
    }), ctx(planId));
    const first = await (order === "rsvp-first" ? reply() : join());
    const second = await (order === "rsvp-first" ? join() : reply());
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstBody = await first.json() as { memberToken: string };
    const secondBody = await second.json() as { memberToken: string };
    const firstMember = await planMemberIdentity(planId, firstBody.memberToken);
    const secondMember = await planMemberIdentity(planId, secondBody.memberToken);
    expect(firstMember?.memberId).toBeTruthy();
    expect(secondMember?.memberId).toBe(firstMember?.memberId);
    expect((await memoryPlanStore.get(planId))?.crew).toHaveLength(2);
  });

  it("closes joins and seated replies once the night is over", async () => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const headers = await accountWithHandle("late_reply_guest");
    const joined = await JOIN(new Request(`${URL}/${planId}/join`, {
      method: "POST", headers: { ...headers, "idempotency-key": `late-reply-${crypto.randomUUID()}` },
      body: JSON.stringify({ inviteToken }),
    }), ctx(planId));
    const { memberToken } = await joined.json() as { memberToken: string };
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 30 * 60 * 60 * 1000 });
    try {
      const reply = await MEMBER_RSVP(new Request(`${URL}/${planId}/invite-rsvp`, {
        method: "POST", headers, body: JSON.stringify({ inviteToken, memberToken, status: "maybe" }),
      }), ctx(planId));
      const late = await classicJoin(planId, inviteToken, "Sam");
      for (const response of [reply, late]) {
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ code: "PLAN_CLOSED" });
      }
      expect((await memoryPlanStore.get(planId))?.crew).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps joins open past the first start while a time vote is open", async () => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const state = await memoryPlanStore.get(planId);
    const startTime = Date.parse(state!.plan.startTime);
    const now = startTime + 13 * 60 * 60 * 1000;
    memoryTimePolls.set(planId, {
      kind: "open", starts: [1, 2].map((day) => new Date(now + day * 24 * 60 * 60 * 1000).toISOString()), votes: new Map(),
      startTime, revision: Number(state!.plan.routeRevision ?? 1), invite: inviteToken, expires: now + 2 * 24 * 60 * 60 * 1000,
    });
    vi.useFakeTimers({ toFake: ["Date"], now });
    try {
      expect((await classicJoin(planId, inviteToken, "Sam")).status).toBe(200);
      memoryTimePolls.delete(planId);
      expect((await classicJoin(planId, inviteToken, "Alex")).status).toBe(409);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["going", "maybe", "declined"] as const)("accepts a first %s reply after joining", async (status) => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const headers = await accountWithHandle("first_reply_guest");
    const joined = await JOIN(new Request(`${URL}/${planId}/join`, {
      method: "POST", headers: { ...headers, "idempotency-key": `first-reply-${crypto.randomUUID()}` },
      body: JSON.stringify({ inviteToken }),
    }), ctx(planId));
    expect(joined.status).toBe(200);
    const { memberToken } = await joined.json() as { memberToken: string };
    const response = await MEMBER_RSVP(new Request(`${URL}/${planId}/invite-rsvp`, {
      method: "POST", headers, body: JSON.stringify({ inviteToken, memberToken, status }),
    }), ctx(planId));
    expect(response.status).toBe(200);
    const body = await response.json() as { isUpdate: boolean; memberToken?: string };
    expect(body.isUpdate).toBe(false);
    expect((await memoryPlanStore.get(planId))?.crew).toHaveLength(status === "going" ? 2 : 1);
    if (status === "going") {
      const joinedMember = await planMemberIdentity(planId, memberToken);
      expect(joinedMember?.memberId).toBeTruthy();
      expect((await planMemberIdentity(planId, body.memberToken))?.memberId)
        .toBe(joinedMember?.memberId);
    }
  });

  it.each(["going", "maybe", "declined"] as const)("updates an earlier reply to %s after joining", async (status) => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const headers = await accountWithHandle("existing_reply_guest");
    const first = await PUBLIC_RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
      method: "POST", headers, body: JSON.stringify({ status: "maybe" }),
    }), tokenCtx(inviteToken));
    expect(first.status).toBe(200);
    const joined = await JOIN(new Request(`${URL}/${planId}/join`, {
      method: "POST", headers: { ...headers, "idempotency-key": `existing-reply-${crypto.randomUUID()}` },
      body: JSON.stringify({ inviteToken }),
    }), ctx(planId));
    const { memberToken } = await joined.json() as { memberToken: string };
    expect(joined.status).toBe(200);
    const response = await MEMBER_RSVP(new Request(`${URL}/${planId}/invite-rsvp`, {
      method: "POST", headers, body: JSON.stringify({ inviteToken, memberToken, status }),
    }), ctx(planId));
    expect(response.status).toBe(200);
    expect((await memoryPlanStore.get(planId))?.crew).toHaveLength(status === "going" ? 2 : 1);
  });

  it.each(["maybe", "declined"] as const)("removes the account seat for %s without a capability", async (status) => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const headers = await accountWithHandle("public_reply_guest");
    const joined = await JOIN(new Request(`${URL}/${planId}/join`, {
      method: "POST", headers: { ...headers, "idempotency-key": `public-reply-${crypto.randomUUID()}` },
      body: JSON.stringify({ inviteToken }),
    }), ctx(planId));
    expect(joined.status).toBe(200);
    const response = await PUBLIC_RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
      method: "POST", headers, body: JSON.stringify({ status }),
    }), tokenCtx(inviteToken));
    expect(response.status).toBe(200);
    expect((await memoryPlanStore.get(planId))?.crew).toHaveLength(1);
  });

  it("keeps one account seat when two joins arrive together", async () => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const headers = await accountWithHandle("concurrent_guest");
    const join = () => JOIN(new Request(`${URL}/${planId}/join`, {
      method: "POST", headers: { ...headers, "idempotency-key": `one-seat-${crypto.randomUUID()}` },
      body: JSON.stringify({ inviteToken }),
    }), ctx(planId));
    const responses = await Promise.all([join(), join()]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const bodies = await Promise.all(responses.map((response) => response.json())) as Array<{ memberToken: string }>;
    const members = await Promise.all(bodies.map((body) => planMemberIdentity(planId, body.memberToken)));
    expect(members[0]?.memberId).toBeTruthy();
    expect(members[1]?.memberId).toBe(members[0]?.memberId);
    expect((await memoryPlanStore.get(planId))?.crew).toHaveLength(2);
  });

  it("claims an anonymous seat on a verified retry", async () => {
    const { planId } = await hostWithClassicLink();
    const anonymous = await memoryPlanStore.join(planId, "Guest", {
      collaborationAuthorized: true, idempotencyKey: "account-transition-join",
    });
    expect(anonymous.ok).toBe(true);
    if (!anonymous.ok) return;
    const anonymousMember = await planMemberIdentity(planId, anonymous.memberToken);
    expect(anonymousMember?.memberId).toBeTruthy();
    const options = { collaborationAuthorized: true, idempotencyKey: "account-transition-join", userId: "user-transition" };
    const claimed = await memoryPlanStore.join(planId, "Guest", options);
    const replay = await memoryPlanStore.join(planId, "Guest", options);
    expect(claimed.ok).toBe(true);
    expect(replay.ok).toBe(true);
    if (!claimed.ok || !replay.ok) return;
    expect((await planMemberIdentity(planId, claimed.memberToken))?.memberId).toBe(anonymousMember?.memberId);
    expect((await planMemberIdentity(planId, replay.memberToken))?.memberId).toBe(anonymousMember?.memberId);
    expect((await memoryPlanStore.get(planId))?.crew).toHaveLength(2);
  });

  it("lets a guest who joined through the classic link vote, propose, add a need and check in", async () => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const joined = await classicJoin(planId, inviteToken);
    expect(joined.status).toBe(200);
    const guest = await joined.json() as { memberToken: string; role: string; collaborationAuthorized: boolean };
    expect(guest).toMatchObject({ role: "guest", collaborationAuthorized: true });

    const need = await ADD_CONSTRAINT(new Request(`${URL}/${planId}/constraints`, {
      method: "POST",
      headers: { authorization: `Bearer ${guest.memberToken}`, "idempotency-key": "one-capability-need" },
      body: JSON.stringify({ kind: "accessibility", value: "Step-free please", priority: "preference" }),
    }), ctx(planId));
    expect(need.status).toBe(201);

    const proposalId = await guestProposal(planId, guest.memberToken);
    const vote = await VOTE(new Request(`${URL}/${planId}/proposals/${proposalId}/votes`, {
      method: "POST",
      headers: { authorization: `Bearer ${guest.memberToken}`, "idempotency-key": "one-capability-vote" },
      body: JSON.stringify({ value: "approve" }),
    }), proposalCtx(planId, proposalId));
    expect(vote.status).toBeLessThan(300);

    const checkIn = await ACTION(new Request(`${URL}/${planId}/actions`, {
      method: "POST",
      headers: { "idempotency-key": "one-capability-arrived" },
      body: JSON.stringify({ memberToken: guest.memberToken, type: "arrived", stopPosition: 0 }),
    }), ctx(planId));
    expect(checkIn.status).toBe(201);
  });

  it("keeps saving the route, deciding proposals, rotating the link and removing RSVPs with the host", async () => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const guest = await (await classicJoin(planId, inviteToken)).json() as { memberToken: string };
    const auth = { authorization: `Bearer ${guest.memberToken}` };

    const swap = await ACTION(new Request(`${URL}/${planId}/actions`, {
      method: "POST",
      headers: { "idempotency-key": "one-capability-swap" },
      body: JSON.stringify({ memberToken: guest.memberToken, type: "swapped", stopPosition: 1 }),
    }), ctx(planId));
    expect(swap.status).toBe(403);

    const save = await PATCH(new Request(`${URL}/${planId}`, {
      method: "PATCH",
      headers: auth,
      body: JSON.stringify({ status: "ready" }),
    }), ctx(planId));
    expect(save.status).toBe(403);

    const proposalId = await guestProposal(planId, guest.memberToken);
    const decision = await DECIDE(new Request(`${URL}/${planId}/proposals/${proposalId}/decision`, {
      method: "POST",
      headers: { ...auth, "idempotency-key": "one-capability-decision" },
      body: JSON.stringify({ decision: "accepted" }),
    }), proposalCtx(planId, proposalId));
    expect(decision.status).toBe(403);

    const rotate = await ROTATE(new Request(`${URL}/${planId}/invite-rotate`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({}),
    }), ctx(planId));
    expect(rotate.status).toBe(403);
    expect(await rotate.json()).toMatchObject({ code: "PLAN_INVITE_ROTATE_FORBIDDEN" });

    const removal = await REMOVE_RSVP(new Request(`${URL}/${planId}/invite-rsvp`, {
      method: "DELETE",
      headers: await accountWithHandle("guest_priya"),
      body: JSON.stringify({ rsvpId: "00000000-0000-4000-8000-000000000000", memberToken: guest.memberToken }),
    }), ctx(planId));
    expect(removal.status).toBe(403);
    expect(await removal.json()).toMatchObject({ code: "PLAN_INVITE_RSVP_FORBIDDEN" });
  });

  it("still refuses a bare plan id with PLAN_INVITE_REQUIRED", async () => {
    const { planId } = await hostWithClassicLink();
    const bare = await classicJoin(planId, undefined);
    expect(bare.status).toBe(403);
    expect(await bare.json()).toMatchObject({ code: "PLAN_INVITE_REQUIRED" });
  });

  it("shuts the old link after a rotate, for joins, RSVPs and seat lifts alike", async () => {
    const { planId, hostToken, inviteToken } = await hostWithClassicLink();
    const before = await (await classicJoin(planId, inviteToken, "Early")).json() as { memberToken: string };
    const rotated = await ROTATE(new Request(`${URL}/${planId}/invite-rotate`, {
      method: "POST",
      headers: { authorization: `Bearer ${hostToken}` },
      body: JSON.stringify({}),
    }), ctx(planId));
    expect(rotated.status).toBe(200);
    const { inviteToken: fresh } = await rotated.json() as { inviteToken: string };
    expect(fresh).not.toBe(inviteToken);

    const late = await classicJoin(planId, inviteToken, "Late");
    expect(late.status).toBe(403);
    expect(await late.json()).toMatchObject({ code: "PLAN_INVITE_INVALID" });

    const lateRsvp = await PUBLIC_RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
      method: "POST",
      headers: await accountWithHandle("late_guest"),
      body: JSON.stringify({ status: "going" }),
    }), tokenCtx(inviteToken));
    expect(lateRsvp.status).toBe(404);

    // The guest seated before the rotate keeps the seat they already had,
    // exactly as before: a rotate stops new people, it removes nobody.
    expect(await planMemberIdentity(planId, before.memberToken)).toMatchObject({ role: "guest", collaborationAuthorized: true });

    const legacy = await memoryPlanStore.join(planId, "Legacy", { collaborationAuthorized: false, idempotencyKey: "one-capability-legacy" });
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    const staleLift = await REDEEM(new Request(`${URL}/${planId}/invites/redeem`, {
      method: "POST",
      headers: { authorization: `Bearer ${legacy.memberToken}` },
      body: JSON.stringify({ inviteToken }),
    }), ctx(planId));
    expect(staleLift.status).toBe(403);
    expect(await planMemberIdentity(planId, legacy.memberToken)).toMatchObject({ collaborationAuthorized: false });
  });

  it("lifts a guest seated read-only before this rule when they re-open the current link", async () => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const legacy = await memoryPlanStore.join(planId, "Legacy", { collaborationAuthorized: false, idempotencyKey: "one-capability-lift" });
    expect(legacy.ok).toBe(true);
    if (!legacy.ok) return;
    const lift = await REDEEM(new Request(`${URL}/${planId}/invites/redeem`, {
      method: "POST",
      headers: { authorization: `Bearer ${legacy.memberToken}` },
      body: JSON.stringify({ inviteToken }),
    }), ctx(planId));
    expect(lift.status).toBe(200);
    expect(await lift.json()).toEqual({ ok: true, collaborationAuthorized: true, inviteId: null });
    expect(await planMemberIdentity(planId, legacy.memberToken)).toMatchObject({ collaborationAuthorized: true });

    const stranger = await REDEEM(new Request(`${URL}/${planId}/invites/redeem`, {
      method: "POST",
      headers: { authorization: `Bearer ${"f".repeat(64)}` },
      body: JSON.stringify({ inviteToken }),
    }), ctx(planId));
    expect(stranger.status).toBe(403);
  });

  it("seats a Going RSVP on the invite page with the same capability, and sets the member cookie", async () => {
    const { planId, inviteToken } = await hostWithClassicLink();
    const rsvp = await PUBLIC_RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
      method: "POST",
      headers: await accountWithHandle("sam_guest"),
      body: JSON.stringify({ status: "going" }),
    }), tokenCtx(inviteToken));
    expect(rsvp.status).toBe(200);
    expect(rsvp.headers.get("set-cookie")).toContain(`Path=/api/plans/${planId}`);
    const body = await rsvp.json() as {
      memberToken: string;
      collaborationAuthorized: boolean;
      crewCommitted?: { deliveryToken: string; participants: number; routeReady: boolean };
    };
    expect(body.collaborationAuthorized).toBe(true);
    // Host plus Sam is the crew-night threshold, so this seat carries the receipt.
    expect(body.crewCommitted).toMatchObject({ participants: 2 });
    expect(body.crewCommitted?.deliveryToken).toEqual(expect.any(String));

    const proposalId = await guestProposal(planId, body.memberToken);
    const vote = await VOTE(new Request(`${URL}/${planId}/proposals/${proposalId}/votes`, {
      method: "POST",
      headers: { authorization: `Bearer ${body.memberToken}`, "idempotency-key": "one-capability-rsvp-vote" },
      body: JSON.stringify({ value: "approve" }),
    }), proposalCtx(planId, proposalId));
    expect(vote.status).toBeLessThan(300);

    const later = await PUBLIC_RSVP(new Request(`http://localhost/api/invite/${inviteToken}/rsvp`, {
      method: "POST",
      headers: await accountWithHandle("jo_guest"),
      body: JSON.stringify({ status: "going" }),
    }), tokenCtx(inviteToken));
    expect((await later.json() as { crewCommitted?: unknown }).crewCommitted).toBeUndefined();
  });
});
