import { beforeEach, describe, expect, it } from "vitest";

import { memoryMessageOnlineStore, resetMemoryMessageOnlineStore } from "@/lib/messageOnlineStore.server";

beforeEach(() => resetMemoryMessageOnlineStore());

describe("online setting and heartbeat", () => {
  it("defaults on and preserves a privacy choice across heartbeats", async () => {
    const store = memoryMessageOnlineStore;
    expect((await store.read(["a"])).get("a")).toBeUndefined();
    await store.beat("a", "2026-12-12T12:00:00.000Z");
    expect((await store.read(["a"])).get("a")).toEqual({ showOnline: true, lastSeenAt: "2026-12-12T12:00:00.000Z" });
    await store.beat("a", "2026-12-12T12:00:19.000Z");
    expect((await store.read(["a"])).get("a")?.lastSeenAt).toBe("2026-12-12T12:00:00.000Z");
    await store.setVisible("a", false);
    await store.beat("a", "2026-12-12T12:01:00.000Z");
    expect((await store.read(["a"])).get("a")).toEqual({ showOnline: false, lastSeenAt: "2026-12-12T12:01:00.000Z" });
  });
});

it("shares status only after both people send, and withholds it after unsend or block", async () => {
  const { __seedMemoryOwnedProfile, __resetMemoryProfiles } = await import("@/lib/profileStore");
  const { __resetMemoryMessages, memoryMessagesStore } = await import("@/lib/messagesStore");
  const { clearSocialMemoryBlocks, setSocialMemoryBlock } = await import("@/lib/socialBlockMemory");
  const { readOnlineHandles } = await import("@/lib/messageOnlineStore.server");
  __resetMemoryProfiles(); __resetMemoryMessages(); clearSocialMemoryBlocks();
  const amy = __seedMemoryOwnedProfile("amy", "account-a");
  const bea = __seedMemoryOwnedProfile("bea", "account-b");
  __seedMemoryOwnedProfile("cat", "account-c");
  await memoryMessageOnlineStore.beat("account-a");
  await memoryMessageOnlineStore.beat("account-b");
  await memoryMessageOnlineStore.beat("account-c");
  await memoryMessagesStore.openGroupConversation("amy", ["bea", "cat"], null);
  const chat = await memoryMessagesStore.openConversation("amy", "bea");
  expect(chat).not.toBeNull();
  await memoryMessagesStore.send(chat!, "amy", "Hello");
  expect(await readOnlineHandles("account-a", "amy")).toEqual([]);
  expect(await readOnlineHandles("account-b", "bea")).toEqual([]);
  const reply = await memoryMessagesStore.send(chat!, "bea", "Hello back");
  expect(await readOnlineHandles("account-a", "amy")).toEqual(["bea"]);
  expect(await readOnlineHandles("account-b", "bea")).toEqual(["amy"]);
  expect(await readOnlineHandles("account-c", "cat")).toEqual([]);
  setSocialMemoryBlock(amy.id, bea.id, true);
  expect(await readOnlineHandles("account-b", "bea")).toEqual([]);
  clearSocialMemoryBlocks();
  await memoryMessageOnlineStore.setVisible("account-b", false);
  expect(await readOnlineHandles("account-a", "amy")).toEqual([]);
  expect(await readOnlineHandles("account-b", "bea")).toEqual([]);
  await memoryMessageOnlineStore.setVisible("account-b", true);
  await memoryMessagesStore.unsendMessage(chat!, reply!.message.id, "bea");
  expect(await readOnlineHandles("account-a", "amy")).toEqual([]);
});
