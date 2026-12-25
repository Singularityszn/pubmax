import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  profileMayWearAvatar,
} from "@/lib/avatarResolve";
import {
  __resetMemoryProfiles,
  __tombstoneMemoryProfile,
  memoryProfileStore,
} from "@/lib/profileStore";
import { profileImageServingKey } from "@/lib/profileImageSlots";

const GENERATION = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

async function seedApproved(handle: string, userId: string) {
  await memoryProfileStore.createOwned(handle, userId);
  const profile = await memoryProfileStore.getByHandle(handle);
  return memoryProfileStore.setOwnedImage(handle, "avatar", {
    objectKey: profileImageServingKey("avatar", profile!.id, GENERATION),
    generation: GENERATION,
    moderationState: "approved",
  });
}

beforeEach(() => {
  __resetMemoryProfiles();
});

describe("avatarResolve", () => {
  it("refuses unlinked or tombstoned profiles", async () => {
    await memoryProfileStore.ensure("ghost");
    const unlinked = await memoryProfileStore.getByHandle("ghost");
    expect(profileMayWearAvatar(unlinked)).toBe(false);

    await seedApproved("live", "uid-1");
    const linked = await memoryProfileStore.getByHandle("live");
    expect(profileMayWearAvatar(linked)).toBe(true);
    __tombstoneMemoryProfile("live");
    const tomb = await memoryProfileStore.getByHandle("live");
    expect(profileMayWearAvatar(tomb)).toBe(false);
  });
});
