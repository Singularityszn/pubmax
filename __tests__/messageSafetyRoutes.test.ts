import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Same house pattern as messagesRoute: the in-memory stores, pinned at the
// @/lib/supabase seam, and the caller set through the authServer seam.
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return { ...actual, callerUserId: async () => authState.userId };
});

import { POST as POST_INBOX } from "@/app/api/messages/route";
import { POST as POST_THREAD } from "@/app/api/messages/[id]/route";
import * as accountPublicAccess from "@/lib/accountPublicAccess.server";
import { __resetMemoryFollows, memoryFollowStore } from "@/lib/followStore";
import { MESSAGE_BLOCKED_LINE, MESSAGE_MATES_ONLY_LINE } from "@/lib/messageSafety";
import { __resetMemoryMessages, memoryMessagesStore } from "@/lib/messagesStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import {
  __resetMemoryPrivateIdentities,
  memoryPrivateIdentityStore,
} from "@/lib/privateIdentityStore";
import {
  __resetMemoryProfiles,
  __seedMemoryOwnedProfile,
  memoryProfileStore,
} from "@/lib/profileStore";
import * as socialAccess from "@/lib/socialAccessServer";
import * as storyStore from "@/lib/socialStoryStore.server";
import type { SocialStory } from "@/lib/socialStories";
import { clearSocialMemoryBlocks, setSocialMemoryBlock } from "@/lib/socialBlockMemory";

const BASE = "http://localhost/api/messages";
const PEOPLE = ["ken", "sam", "max", "jen", "mallory"];

function asUser(handle: string): void {
  authState.userId = `user-${handle}`;
}

function postInbox(body: unknown): Promise<Response> {
  return POST_INBOX(
    new Request(BASE, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function postThread(id: string, body: unknown): Promise<Response> {
  return POST_THREAD(new Request(`${BASE}/${id}`, { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });
}

async function profileId(handle: string): Promise<string> {
  const profile = await memoryProfileStore.getByHandle(handle);
  if (!profile) throw new Error(`no profile for ${handle}`);
  return profile.id;
}

async function block(blocker: string, blocked: string): Promise<void> {
  setSocialMemoryBlock(await profileId(blocker), await profileId(blocked), true);
}

async function openPair(from: string, to: string): Promise<string> {
  asUser(from);
  const res = await postInbox({ action: "open", handle: from, other: to });
  expect(res.status).toBe(200);
  return ((await res.json()) as { conversationId: string }).conversationId;
}

beforeEach(async () => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  authState.userId = null;
  __resetMemoryMessages();
  __resetMemoryProfiles();
  __resetPintDrops();
  __resetMemoryPrivateIdentities();
  accountPublicAccess.__resetMemoryProfileWithdrawals();
  clearSocialMemoryBlocks();
  __resetMemoryFollows();
  for (const handle of PEOPLE) {
    __seedMemoryOwnedProfile(handle, `user-${handle}`);
  }
  for (const from of PEOPLE) {
    for (const to of PEOPLE) {
      if (from !== to) await memoryFollowStore.follow(from, to);
    }
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("suspension closes every message write", () => {
  it.each(["open", "send", "open-group"])("refuses %s without creating a conversation", async (action) => {
    accountPublicAccess.__setMemoryProfileWithdrawn(await profileId("ken"), true);
    asUser("ken");
    const response = await postInbox({ action, handle: "ken", other: "sam", participants: ["sam", "max"], body: "Pint?" });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_SUSPENDED", retryable: false });
    expect((await memoryMessagesStore.listConversations("ken")).conversations).toEqual([]);
  });

  it.each(["open", "send", "open-group"])("refuses %s when suspension storage is unavailable", async (action) => {
    vi.spyOn(accountPublicAccess, "isHandleAccountWithdrawn").mockRejectedValue(new Error("unavailable"));
    asUser("ken");
    const response = await postInbox({ action, handle: "ken", other: "sam", participants: ["sam", "max"], body: "Pint?" });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "UNAVAILABLE", retryable: true });
    expect((await memoryMessagesStore.listConversations("ken")).conversations).toEqual([]);
  });

  it.each(["direct", "group"])("refuses an existing %s thread send without writing a message", async (kind) => {
    asUser("ken");
    const opened = await postInbox(kind === "direct"
      ? { action: "open", handle: "ken", other: "sam" }
      : { action: "open-group", handle: "ken", participants: ["sam", "max"] });
    expect(opened.status).toBe(kind === "direct" ? 200 : 201);
    const { conversationId } = await opened.json();
    accountPublicAccess.__setMemoryProfileWithdrawn(await profileId("ken"), true);
    const refused = await postThread(conversationId, { action: "send", handle: "ken", body: "Pint?" });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "ACCOUNT_SUSPENDED" });
    const withdrawal = vi.spyOn(accountPublicAccess, "isHandleAccountWithdrawn").mockRejectedValue(new Error("unavailable"));
    const unavailable = await postThread(conversationId, { action: "send", handle: "ken", body: "Pint?" });
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: "UNAVAILABLE", retryable: true });
    expect(await memoryMessagesStore.listMessages(conversationId, "ken")).toEqual([]);
    withdrawal.mockRestore();
    accountPublicAccess.__setMemoryProfileWithdrawn(await profileId("ken"), false);
    expect((await postThread(conversationId, { action: "send", handle: "ken", body: "Pint?" })).status).toBe(201);
    expect(await memoryMessagesStore.listMessages(conversationId, "ken")).toHaveLength(1);
  });
});

describe("a block closes DMs both ways and names nobody", () => {
  it("refuses to open a conversation in either direction with one sentence", async () => {
    await block("ken", "sam");

    asUser("ken");
    const blocker = await postInbox({ action: "open", handle: "ken", other: "sam" });
    asUser("sam");
    const blocked = await postInbox({ action: "open", handle: "sam", other: "ken" });

    expect(blocker.status).toBe(403);
    expect(blocked.status).toBe(403);
    const blockerBody = await blocker.json();
    const blockedBody = await blocked.json();
    expect(blockerBody).toMatchObject({ error: MESSAGE_BLOCKED_LINE, code: "MESSAGE_BLOCKED" });
    // The two sides read the SAME body, so neither learns who set the block.
    expect(blockedBody).toEqual(blockerBody);
  });

  it("refuses a send that would open a conversation across a block", async () => {
    await block("sam", "ken");
    asUser("ken");
    const res = await postInbox({ action: "send", handle: "ken", other: "sam", body: "Pint?" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(MESSAGE_BLOCKED_LINE);
  });

  it("refuses a send into an existing direct thread after either side blocks", async () => {
    const conversationId = await openPair("ken", "sam");
    await block("sam", "ken");

    asUser("ken");
    const fromBlocked = await postThread(conversationId, { action: "send", handle: "ken", body: "Pint?" });
    asUser("sam");
    const fromBlocker = await postThread(conversationId, { action: "send", handle: "sam", body: "No" });

    expect(fromBlocked.status).toBe(403);
    expect(fromBlocker.status).toBe(403);
    expect(await fromBlocker.json()).toEqual(await fromBlocked.json());
  });

  it("refuses a send into a direct thread with a deleted account, as a new thread to them is refused", async () => {
    const deleted = "x0123456789abcdef0123";
    const conversationId = await memoryMessagesStore.openConversation("ken", deleted);
    asUser("ken");
    const res = await postThread(conversationId!, { action: "send", handle: "ken", body: "Still there?" });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "NOT_FOUND", error: "We couldn't find that person." });
  });

  it("answers an outsider the same 404 as before, never the block refusal", async () => {
    const conversationId = await openPair("ken", "sam");
    await block("sam", "ken");
    asUser("mallory");
    const res = await postThread(conversationId, { action: "send", handle: "mallory", body: "hi" });
    expect(res.status).toBe(404);
  });

  it("refuses a group when any two members have a block between them", async () => {
    // Neither of the blocked pair is the opener.
    await block("max", "jen");
    asUser("ken");
    const res = await postInbox({
      action: "open-group",
      handle: "ken",
      participants: ["sam", "max", "jen"],
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(MESSAGE_BLOCKED_LINE);
  });
});

describe.each([null, "2015-01-01"])("messaging without an age check (%s)", (dateOfBirth) => {
  beforeEach(async () => {
    if (dateOfBirth) {
      await memoryPrivateIdentityStore.updateDetails("user-ken", { dateOfBirth });
    }
    asUser("ken");
  });

  it("opens a conversation with only a claimed handle", async () => {
    const res = await postInbox({ action: "open", handle: "ken", other: "sam" });
    expect(res.status).toBe(200);
    expect((await memoryMessagesStore.listConversations("ken")).conversations).toHaveLength(1);
  });

  it("sends by handle and stores the reply", async () => {
    const res = await postInbox({ action: "send", handle: "ken", other: "sam", body: "See you there" });
    expect(res.status).toBe(201);
    const { conversationId } = await res.json();
    expect(await memoryMessagesStore.listMessages(conversationId, "sam")).toMatchObject([
      { body: "See you there", senderHandle: "ken" },
    ]);
  });

  it("replies to a readable story without an age answer", async () => {
    const storyId = "10000000-0000-4000-8000-000000000001";
    vi.spyOn(socialAccess, "requireVerifiedSocialActor").mockResolvedValue({
      ok: true,
      authUserId: "user-ken",
      actor: { accountId: "user-ken", profileId: await profileId("ken"), handle: "ken" },
    });
    const story: SocialStory = {
      id: storyId, authorHandle: "sam", authorName: null, avatarUrl: null,
      kind: "video", caption: "Friday", venueName: null, durationSeconds: 10,
      state: "approved", createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(), owned: false, seen: false,
    };
    const readStory = vi.spyOn(storyStore, "readSocialStory").mockResolvedValue(story);
    const body = { action: "send", handle: "ken", other: "sam", body: "See you there", storyId };
    const res = await postInbox(body);
    expect(res.status).toBe(201);
    const { conversationId } = await res.json();
    expect(await memoryMessagesStore.listMessages(conversationId, "sam")).toMatchObject([
      { body: "Reply to your story: See you there", senderHandle: "ken" },
    ]);
    readStory.mockResolvedValue(undefined);
    expect((await postInbox(body)).status).toBe(404);
    expect(await memoryMessagesStore.listMessages(conversationId, "sam")).toHaveLength(1);
  });

  it("shares a Social post link into an existing thread", async () => {
    const conversationId = await openPair("ken", "sam");
    const body = "/social?post=10000000-0000-4000-8000-000000000001";
    const res = await postThread(conversationId, { action: "send", handle: "ken", body });
    expect(res.status).toBe(201);
    expect(await memoryMessagesStore.listMessages(conversationId, "sam")).toMatchObject([{ body }]);
  });

  it("opens a group, sends and changes its details", async () => {
    const res = await postInbox({ action: "open-group", handle: "ken", participants: ["sam", "max"] });
    expect(res.status).toBe(201);
    const { conversationId } = await res.json();
    expect((await postThread(conversationId, { action: "send", handle: "ken", body: "Group plans" })).status).toBe(201);
    expect((await postThread(conversationId, { action: "rename-group", handle: "ken", title: "Friday plans" })).status).toBe(200);
    expect(await memoryMessagesStore.membership(conversationId)).toMatchObject({ title: "Friday plans" });
  });
});

describe("the happy path is unchanged", () => {
  it("opens, sends and replies between two mates with no block", async () => {
    const conversationId = await openPair("ken", "sam");
    asUser("ken");
    expect((await postThread(conversationId, { action: "send", handle: "ken", body: "Pint?" })).status).toBe(201);
    asUser("sam");
    expect((await postThread(conversationId, { action: "send", handle: "sam", body: "Go on" })).status).toBe(201);
    asUser("ken");
    const group = await postInbox({ action: "open-group", handle: "ken", participants: ["sam", "max"] });
    expect(group.status).toBe(201);
  });

  it("a block elsewhere does not touch an unrelated pair", async () => {
    await block("max", "jen");
    const conversationId = await openPair("ken", "sam");
    asUser("ken");
    expect((await postThread(conversationId, { action: "send", handle: "ken", body: "Pint?" })).status).toBe(201);
  });
});

describe("a new conversation needs mates", () => {
  it("refuses to open a conversation when the other side does not follow back", async () => {
    await memoryFollowStore.unfollow("sam", "ken");

    asUser("ken");
    const res = await postInbox({ action: "open", handle: "ken", other: "sam" });

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      error: MESSAGE_MATES_ONLY_LINE,
      code: "MESSAGE_MATES_ONLY",
    });
  });

  it("refuses a send-by-handle when only the recipient follows", async () => {
    await memoryFollowStore.unfollow("ken", "sam");

    asUser("ken");
    const res = await postInbox({ action: "send", handle: "ken", other: "sam", body: "Pint?" });

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("MESSAGE_MATES_ONLY");
  });

  it("refuses a whole group when the opener is not mates with one member", async () => {
    await memoryFollowStore.unfollow("max", "ken");

    asUser("ken");
    const res = await postInbox({ action: "open-group", handle: "ken", participants: ["sam", "max"] });

    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(MESSAGE_MATES_ONLY_LINE);
  });

  it("lets a block answer first, so the refusal still names nobody", async () => {
    await memoryFollowStore.unfollow("sam", "ken");
    await block("sam", "ken");

    asUser("ken");
    const res = await postInbox({ action: "open", handle: "ken", other: "sam" });

    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(MESSAGE_BLOCKED_LINE);
  });

  it("keeps an existing pair reachable after they stop being mates", async () => {
    const conversationId = await openPair("ken", "sam");
    await memoryFollowStore.unfollow("sam", "ken");

    asUser("ken");
    const reopened = await postInbox({ action: "open", handle: "ken", other: "sam" });
    expect(reopened.status).toBe(200);
    expect((await reopened.json()).conversationId).toBe(conversationId);

    const sent = await postInbox({ action: "send", handle: "ken", other: "sam", body: "Still on?" });
    expect(sent.status).toBe(201);
    expect((await sent.json()).conversationId).toBe(conversationId);
  });

  it("refuses with a retryable 503 when the store cannot say whether the pair has a conversation", async () => {
    vi.spyOn(memoryMessagesStore, "findConversation").mockRejectedValueOnce(new Error("down"));

    asUser("ken");
    const res = await postInbox({ action: "open", handle: "ken", other: "sam" });

    expect(res.status).toBe(503);
    expect((await res.json()).retryable).toBe(true);
  });

  it("refuses with a retryable 503 when the follow store cannot answer", async () => {
    vi.spyOn(memoryFollowStore, "edgesWith").mockRejectedValueOnce(new Error("down"));

    asUser("ken");
    const res = await postInbox({ action: "open", handle: "ken", other: "sam" });

    expect(res.status).toBe(503);
    expect((await res.json()).retryable).toBe(true);
  });
});
