import { beforeEach, expect, it, vi } from "vitest";

// External Auth and relationship RPCs are fixtures. The join, membership, follow,
// notification and ownership paths use the real local stores and handlers.
const accounts = vi.hoisted(() => new Map([
  ["local-host", "11111111-1111-4111-8111-111111111111"],
  ["local-guest", "22222222-2222-4222-8222-222222222222"],
  ["local-stranger", "33333333-3333-4333-8333-333333333333"],
  ["local-mate", "44444444-4444-4444-8444-444444444444"],
]));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    getSupabaseAdmin: () => ({
      auth: {
        getUser: async (token: string) => ({
          data: { user: accounts.has(token) ? { id: accounts.get(token) } : null },
          error: accounts.has(token) ? null : { status: 401 },
        }),
      },
    }),
  };
});

import { POST as JOIN } from "@/app/api/plans/[id]/join/route";
import { POST as FOLLOW } from "@/app/api/profiles/[handle]/follow/route";
import { GET as INBOX } from "@/app/api/notifications/route";
import { __resetMemoryFollows, memoryFollowStore } from "@/lib/followStore";
import { __resetMemoryNotifications } from "@/lib/notificationsStore";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import { __resetMemoryPlans, memoryPlanStore, planInviteToken, planMemberIdentity } from "@/lib/planStore";
import { claimPlanMembership, planCrewUserIds } from "@/lib/planCrewIdentity";
import { __resetPlanCollaboration, planCollaborationStore } from "@/lib/planCollaborationStore";
import { clearSocialMemoryBlocks } from "@/lib/socialBlockMemory";
import { __resetMemoryProfileWithdrawals } from "@/lib/accountPublicAccess.server";
import type { NotificationDTO } from "@/lib/notifications";

beforeEach(async () => {
  __resetMemoryProfileWithdrawals();
  __resetMemoryPlans();
  __resetPlanCollaboration();
  __resetMemoryFollows();
  __resetMemoryNotifications();
  __resetMemoryProfiles();
  clearSocialMemoryBlocks();
  for (const handle of ["host", "guest", "stranger", "mate"]) {
    await memoryProfileStore.createOwned(handle, accounts.get(`local-${handle}`)!);
  }
});

async function createPlan(claimHost = true) {
  const created = await memoryPlanStore.create({
    title: "A local night together",
    creatorName: "Host",
    startTime: new Date(Date.now() + 7_200_000).toISOString(),
    stops: [{ venueId: "venue-1f5ygjb", venueName: "The Crown" }],
  }, { idempotencyKey: crypto.randomUUID() });
  if (!created.ok) throw new Error(created.error);
  const id = created.plan.plan.id;
  const identity = await planMemberIdentity(id, created.memberToken);
  expect(identity).not.toBeNull();
  if (claimHost) {
    expect(await claimPlanMembership(id, identity!.memberId, accounts.get("local-host")!)).toBe("claimed");
  }
  const invite = await planInviteToken(id);
  if (!invite.ok || !invite.inviteToken) throw new Error("Missing local invite");
  return { id, inviteToken: invite.inviteToken, memberToken: created.memberToken };
}

function join(id: string, inviteToken: string, key: string = crypto.randomUUID(), token: string | null = "local-guest") {
  return JOIN(new Request(`http://localhost/api/plans/${id}/join`, {
    method: "POST",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "idempotency-key": key },
    body: JSON.stringify({ name: "Guest", inviteToken }),
  }), { params: Promise.resolve({ id }) });
}

async function inbox(token: string | null, handle: string) {
  const response = await INBOX(new Request(`http://localhost/api/notifications?handle=${handle}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  }));
  return { status: response.status, body: await response.json() as { notifications: NotificationDTO[]; unread: number } };
}

function signal(actorHandle: string) {
  return { actorHandle, kind: "follow", subjectRef: actorHandle, read: false };
}

it.each(["classic", "collaboration"] as const)("claims a %s seat without following the host", async (kind) => {
  const plan = await createPlan();
  const invite = kind === "classic" ? plan.inviteToken : await (async () => {
    const result = await planCollaborationStore().createInvite(plan.id, plan.memberToken, {
      expiresInMinutes: 30, idempotencyKey: crypto.randomUUID(),
    });
    if (!result.ok) throw new Error(result.error);
    return result.token;
  })();
  const key = crypto.randomUUID();
  const joined = await join(plan.id, invite, key);
  expect(joined.status).toBe(200);
  const body = await joined.json();
  expect(body).toMatchObject({ role: "guest", collaborationAuthorized: true });
  expect((await join(plan.id, invite, key)).status).toBe(200);
  expect(await planCrewUserIds(plan.id)).toMatchObject({ ok: true, value: [
    { userId: accounts.get("local-host") }, { userId: accounts.get("local-guest") },
  ] });
  expect(await memoryFollowStore.isFollowing("host", "guest")).toBe(false);
  expect(await memoryFollowStore.isFollowing("guest", "host")).toBe(false);
  expect((await inbox("local-host", "host")).body.notifications).toEqual([]);
  expect((await inbox("local-guest", "guest")).body.notifications).toEqual([]);

  const followed = await FOLLOW(new Request("http://localhost/api/profiles/host/follow", {
    method: "POST",
    headers: { authorization: "Bearer local-guest" },
    body: JSON.stringify({}),
  }), { params: Promise.resolve({ handle: "host" }) });
  expect(followed.status).toBe(200);
  expect((await join(plan.id, invite, key)).status).toBe(200);
  expect(await memoryFollowStore.isFollowing("host", "guest")).toBe(false);
  expect(await memoryFollowStore.isFollowing("guest", "host")).toBe(true);
  expect((await inbox("local-host", "host")).body.notifications).toEqual([expect.objectContaining(signal("guest"))]);
  expect((await inbox("local-guest", "guest")).body.notifications).toEqual([]);
});
