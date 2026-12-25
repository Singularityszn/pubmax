import { beforeEach, describe, expect, it, vi } from "vitest";
import { readActiveAddLinkInvite, writeAddLinkInvite } from "@/lib/addLinkInvite.server";
import { ADD_LINK_LIFETIME_MS, canAcceptAddLink } from "@/lib/addLinkToken";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import { __resetMemoryFollows, memoryFollowStore } from "@/lib/followStore";
import { clearSocialMemoryBlocks, setSocialMemoryBlock } from "@/lib/socialBlockMemory";

beforeEach(() => {
  __resetMemoryProfiles();
  __resetMemoryFollows();
  clearSocialMemoryBlocks();
  vi.useRealTimers();
});

async function setup() {
  const owner = await memoryProfileStore.createOwned("inviteowner", "owner-user");
  const friend = await memoryProfileStore.createOwned("invitefriend", "friend-user");
  const result = await writeAddLinkInvite("owner-user", owner.handle, "create");
  expect(result.status).toBe("ok");
  return { owner, friend, token: result.token! };
}

describe("mutual add capability", () => {
  it("reports active links to their owner after the token is lost", async () => {
    const { owner } = await setup();
    expect(await readActiveAddLinkInvite("owner-user", owner.handle)).toBe(true);
    expect(await readActiveAddLinkInvite("friend-user", owner.handle)).toBeNull();
    await writeAddLinkInvite("owner-user", owner.handle, "revoke_all");
    expect(await readActiveAddLinkInvite("owner-user", owner.handle)).toBe(false);
    await writeAddLinkInvite("owner-user", owner.handle, "create");
    vi.useFakeTimers();
    vi.advanceTimersByTime(ADD_LINK_LIFETIME_MS);
    expect(await readActiveAddLinkInvite("owner-user", owner.handle)).toBe(false);
  });
  it("creates both edges for a private owner and consumes each recipient only once", async () => {
    const { owner, friend, token } = await setup();
    owner.visibility = "private";
    expect((await writeAddLinkInvite("friend-user", owner.handle, "accept", token)).status).toBe("accepted");
    expect(await memoryFollowStore.listMutuals(owner.handle)).toEqual([friend.handle]);
    expect(await memoryFollowStore.listMutuals(friend.handle)).toEqual([owner.handle]);
    await memoryFollowStore.unfollow(owner.handle, friend.handle);
    expect((await writeAddLinkInvite("friend-user", owner.handle, "accept", token)).status).toBe("already");
    expect(await memoryFollowStore.isFollowing(owner.handle, friend.handle)).toBe(false);
  });
  it("revokes every owned link without a token and cannot revoke another owner's links", async () => {
    const { owner, friend, token } = await setup();
    const second = await writeAddLinkInvite("owner-user", owner.handle, "create");
    const other = await writeAddLinkInvite("friend-user", friend.handle, "create");
    expect((await writeAddLinkInvite("friend-user", owner.handle, "revoke_all")).status).toBe("unavailable");
    expect((await writeAddLinkInvite("owner-user", owner.handle, "revoke_all")).status).toBe("ok");
    for (const raw of [token, second.token]) {
      expect((await writeAddLinkInvite("friend-user", owner.handle, "accept", raw)).status).toBe("fallback");
    }
    expect((await writeAddLinkInvite("owner-user", friend.handle, "accept", other.token)).status).toBe("accepted");
    expect((await writeAddLinkInvite("owner-user", owner.handle, "revoke_all")).status).toBe("ok");
  });

  it("refuses forged owner consent and blocks in either direction", async () => {
    const { owner, friend, token } = await setup();
    expect((await writeAddLinkInvite("friend-user", owner.handle, "create")).status).toBe("unavailable");
    expect((await writeAddLinkInvite("friend-user", owner.handle, "revoke", token)).status).toBe("unavailable");
    for (const [from, to] of [[owner.id, friend.id], [friend.id, owner.id]]) {
      setSocialMemoryBlock(from!, to!, true);
      expect((await writeAddLinkInvite("friend-user", owner.handle, "accept", token)).status).toBe("unavailable");
      expect(await memoryFollowStore.listMutuals(owner.handle)).toEqual([]);
      clearSocialMemoryBlocks();
    }
  });
  it("falls back for expired, revoked, self and wrong-owner tokens without creating edges", async () => {
    const { owner, friend, token } = await setup();
    expect((await writeAddLinkInvite("owner-user", owner.handle, "accept", token)).status).toBe("fallback");
    expect((await writeAddLinkInvite("owner-user", friend.handle, "accept", token)).status).toBe("fallback");
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + ADD_LINK_LIFETIME_MS + 1);
    expect((await writeAddLinkInvite("friend-user", owner.handle, "accept", token)).status).toBe("fallback");
    vi.useRealTimers();
    await writeAddLinkInvite("owner-user", owner.handle, "revoke", token);
    expect((await writeAddLinkInvite("friend-user", owner.handle, "accept", token)).status).toBe("fallback");
    expect(await memoryFollowStore.listMutuals(owner.handle)).toEqual([]);
  });
  it("admits at most 25 concurrent distinct recipients", async () => {
    const { owner, token } = await setup();
    const recipients = await Promise.all(Array.from({ length: 26 }, (_, n) => memoryProfileStore.createOwned(`acceptor${n}`, `acceptor-user-${n}`)));
    const outcomes = await Promise.all(recipients.map((person) => writeAddLinkInvite(person.userId!, owner.handle, "accept", token)));
    expect(outcomes.filter((r) => r.status === "accepted")).toHaveLength(25);
    expect(outcomes.filter((r) => r.status === "fallback")).toHaveLength(1);
    expect(await memoryFollowStore.listMutuals(owner.handle)).toHaveLength(25);
  });
  it("refuses deleted or reassigned owners", async () => {
    const { owner, token } = await setup();
    owner.tombstonedAt = new Date().toISOString();
    expect((await writeAddLinkInvite("friend-user", owner.handle, "accept", token)).status).toBe("unavailable");
    delete owner.tombstonedAt;
    owner.userId = "new-owner";
    expect((await writeAddLinkInvite("friend-user", owner.handle, "accept", token)).status).toBe("fallback");
  });
  it("expires at the boundary and refuses exhausted or revoked capabilities", () => {
    expect(canAcceptAddLink({ expiresAt: 10, accepts: 24, revoked: false }, 9)).toBe(true);
    expect(canAcceptAddLink({ expiresAt: 10, accepts: 24, revoked: false }, 10)).toBe(false);
    expect(canAcceptAddLink({ expiresAt: 10, accepts: 25, revoked: false }, 9)).toBe(false);
    expect(canAcceptAddLink({ expiresAt: 10, accepts: 0, revoked: true }, 9)).toBe(false);
  });
});
