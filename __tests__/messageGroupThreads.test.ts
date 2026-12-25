// GROUP THREADS: the rule, the store and the door.
//
// The store was 1:1 in its own type (`participants(): Promise<HandlePair>`) and
// the table said so in SQL. This holds the three halves of widening it
// (docs/adr/0015-group-message-threads.md): the pure policy, the membership
// seam every courtesy check now asks, and the two doors — opening a group whole
// and leaving one.
//
// THE LOAD-BEARING CLAIM is that a DIRECT conversation did not move. Its
// membership is still its own pair columns, nothing was backfilled into the
// members table, and every refusal a 1:1 made it still makes.

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  cleanGroupTitle,
  GROUP_EMPTY_NAME,
  GROUP_TITLE_MAX,
  groupThreadName,
} from "@/lib/messageGroupThread";
import {
  __resetMemoryMessages,
  memoryMessagesStore,
} from "@/lib/messagesStore";

beforeEach(() => {
  __resetMemoryMessages();
});

it("cleans group names and refuses common profanity before and after trimming", () => {
  expect(cleanGroupTitle("  <At the Harp>  ")).toBe("At the Harp");
  expect(cleanGroupTitle("The FＵＣＫ Club")).toBeNull();
  expect(cleanGroupTitle(`${"x".repeat(GROUP_TITLE_MAX)} shit`)).toBeNull();
});

describe("a group is NAMED, never called Group", () => {

  it("says so when there is nobody else left", () => {
    expect(groupThreadName(null, ["ken"], "ken")).toBe(GROUP_EMPTY_NAME);
    expect(groupThreadName(null, ["ken", "x0123456789abcdef0123", "sam"], "ken")).toBe("Deleted user, @sam");
  });
});

describe("the store opens a group whole and lets anybody leave", () => {

  it("lets every member read and send, and nobody else", async () => {
    const opened = await memoryMessagesStore.openGroupConversation(
      "ken",
      ["ken", "sam", "jen"],
      null,
    );
    const id = opened.status === "opened" ? opened.conversationId : "";
    const sent = await memoryMessagesStore.send(id, "jen", "we on for Friday?");
    expect(sent?.membership.kind).toBe("group");
    expect(sent?.membership.handles).toEqual(["ken", "sam", "jen"]);
    await expect(memoryMessagesStore.listMessages(id, "sam")).resolves.toHaveLength(1);
    // THE COURTESY CHECK IS THE SAME ONE, widened past two.
    await expect(memoryMessagesStore.listMessages(id, "mallory")).resolves.toBeNull();
    await expect(memoryMessagesStore.send(id, "mallory", "hi")).resolves.toBeNull();
  });

  it("puts the group in every member's inbox and nobody else's", async () => {
    const opened = await memoryMessagesStore.openGroupConversation(
      "ken",
      ["ken", "sam", "jen"],
      "Friday",
    );
    const id = opened.status === "opened" ? opened.conversationId : "";
    await memoryMessagesStore.send(id, "ken", "pub?");
    for (const handle of ["ken", "sam", "jen"]) {
      const inbox = await memoryMessagesStore.listConversations(handle);
      expect(inbox.conversations.map((c) => c.id)).toContain(id);
      const row = inbox.conversations.find((c) => c.id === id);
      expect(row?.kind).toBe("group");
      expect(row?.title).toBe("Friday");
      expect(row?.memberHandles).toEqual(["ken", "sam", "jen"]);
    }
    await expect(memoryMessagesStore.listConversations("mallory")).resolves.toEqual({
      conversations: [],
      status: "ready",
    });
  });

  it("lets any member leave, however few are left, and never twice", async () => {
    const opened = await memoryMessagesStore.openGroupConversation(
      "ken",
      ["ken", "sam", "jen"],
      null,
    );
    const id = opened.status === "opened" ? opened.conversationId : "";
    await expect(memoryMessagesStore.leaveGroupConversation(id, "jen")).resolves.toBe("left");
    // The words stay; the way in does not.
    await expect(memoryMessagesStore.listMessages(id, "jen")).resolves.toBeNull();
    const inbox = await memoryMessagesStore.listConversations("jen");
    expect(inbox.conversations).toHaveLength(0);
    // A small group is no trap: the last two may go as well.
    await expect(memoryMessagesStore.leaveGroupConversation(id, "sam")).resolves.toBe("left");
    await expect(memoryMessagesStore.membership(id)).resolves.toMatchObject({
      handles: ["ken"],
    });
    // A second leave is the same answer, and it gives nobody a seat back.
    await expect(memoryMessagesStore.leaveGroupConversation(id, "jen")).resolves.toBe("left");
    await expect(memoryMessagesStore.listMessages(id, "jen")).resolves.toBeNull();
  });
});

describe("the group door", () => {
  const post = async (body: Record<string, unknown>) => {
    const { POST } = await import("@/app/api/messages/route");
    return POST(
      new Request("http://localhost/api/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  };

  beforeEach(() => {
    vi.resetModules();
  });

  it("refuses an unsigned caller before it reads a participant list", async () => {
    const res = await post({ action: "open-group", handle: "ken", participants: ["sam", "jen"] });
    expect(res.status).toBe(401);
  });
});
