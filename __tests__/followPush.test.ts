import { beforeEach, describe, expect, it, vi } from "vitest";

import { notifyNewFollower } from "@/lib/followPush.server";
import { __resetMemoryFollows, followStore } from "@/lib/followStore";
import { followOnce } from "@/lib/followWrite.server";
import { memoryMessageNotificationStore as bindings } from "@/lib/messageNotificationStore";
import { notificationsStore } from "@/lib/notificationsStore";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import { clearSocialMemoryBlocks, setSocialMemoryBlock, setSocialMemoryMute } from "@/lib/socialBlockMemory";
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";

const { after, send } = vi.hoisted(() => ({ after: vi.fn(), send: vi.fn() }));
vi.mock("next/server", async (importOriginal) => ({ ...await importOriginal<typeof import("next/server")>(), after }));
vi.mock("@/lib/pushProvider", () => ({ selectPushProvider: (platform: string) => ({
  send: (tokens: string[], payload: unknown) => send(platform, tokens, payload),
}) }));
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase")>(),
  isSupabaseConfigured: () => false,
}));

const session = "10000000-0000-4000-8000-000000000001";

beforeEach(() => {
  __resetMemoryFollows();
  __resetMemoryProfiles();
  clearSocialMemoryBlocks();
  after.mockClear();
  send.mockClear();
  send.mockResolvedValue([]);
});

async function finishPushWork() {
  await Promise.all(after.mock.calls.map(([work]) => work));
}

function webToken(device: string) {
  return encodeWebPushSubscription({
    endpoint: `https://web.push.apple.com/new-follower-${device}`,
    keys: { p256dh: "public_key_material", auth: "secret_auth_material" },
  })!;
}

describe("new follower alerts", () => {
  it("alerts only the recipient's bound devices, once across retries and repeated follows", async () => {
    const actor = await memoryProfileStore.createOwned("follower", "actor-follow-test");
    const recipient = await memoryProfileStore.createOwned("recipient", "recipient-follow-test");
    const web = webToken("recipient");
    const ios = "a1b2c3d4";
    await bindings.savePreferences(recipient.userId!, { enabled: true, preview: false });
    await bindings.saveToken(recipient.userId!, web, session, 1);
    await bindings.saveToken(recipient.userId!, `ios:${ios}`, session, 2);
    await bindings.saveToken(actor.userId!, webToken("actor"), session, 1);

    await Promise.all([followOnce(actor.handle, recipient.handle), followOnce(actor.handle, recipient.handle)]);
    await finishPushWork();
    await followStore().unfollow(actor.handle, recipient.handle);
    await followOnce(actor.handle, recipient.handle);
    await finishPushWork();

    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith("web", [web], expect.objectContaining({
      title: "New follower",
      data: { kind: "follow", url: "/activity" },
    }));
    expect(send).toHaveBeenCalledWith("ios", [ios], {
      title: "@follower",
      body: "New follower",
      threadId: "follows",
      data: { kind: "follow", url: "/u/follower" },
    });
    expect((await notificationsStore().list(recipient.handle)).notifications[0]).toMatchObject({ kind: "follow" });
  });

  it("sends no alert after a block between the follower and the recipient", async () => {
    const actor = await memoryProfileStore.createOwned("follower-blocked", "actor-blocked");
    const recipient = await memoryProfileStore.createOwned("recipient-blocked", "recipient-blocked");
    await bindings.savePreferences(recipient.userId!, { enabled: true, preview: true });
    await bindings.saveToken(recipient.userId!, webToken("blocked"), session, 1);
    await followStore().followIfNew(actor.handle, recipient.handle);
    setSocialMemoryBlock(recipient.id, actor.id, true);

    await notifyNewFollower(actor, recipient);

    expect(send).not.toHaveBeenCalled();
  });

  it.each((["preference", "mute"] as const).flatMap((gate) => [
    { gate, allowed: false },
    { gate, allowed: true },
  ]))("checks $gate delivery with allowed=$allowed", async ({ gate, allowed }) => {
    const fixture = `${gate}-${allowed ? "allowed" : "denied"}`;
    const actor = await memoryProfileStore.createOwned(`follower-${fixture}`, `actor-${fixture}`);
    const recipient = await memoryProfileStore.createOwned(`recipient-${fixture}`, `recipient-${fixture}`);
    const web = webToken(fixture);
    if (!allowed && gate === "mute") setSocialMemoryMute(recipient.id, actor.id, true);
    await bindings.savePreferences(recipient.userId!, { enabled: allowed || gate !== "preference", preview: true });
    await bindings.saveToken(recipient.userId!, web, session, 1);

    await expect(followOnce(actor.handle, recipient.handle)).resolves.toBe("followed");
    await finishPushWork();

    if (allowed) {
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith("web", [web], expect.objectContaining({
        title: "New follower",
        data: { kind: "follow", url: "/activity" },
      }));
    } else {
      expect(send).not.toHaveBeenCalled();
    }
  });
});
