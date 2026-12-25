import { beforeEach, describe, expect, it } from "vitest";

import {
  memoryProfileStore,
  __resetMemoryProfiles,
  profileImageState,
  type ProfileRecord,
} from "@/lib/profileStore";
import { profileImageServingKey } from "@/lib/profileImageSlots";

// Force the in-memory path: Vercel runs vitest with the project env set, which
// would otherwise route the store at the Supabase adapter. Deleting the two keys
// here keeps every case in-process, deterministic, and network-free. (The
// memoryProfileStore under test is the concrete memory implementation, so the
// env only matters for callers that pick a store via isSupabaseConfigured —
// deleting them keeps the whole suite honest regardless.)
beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemoryProfiles();
});

async function seed(handle: string): Promise<ProfileRecord> {
  return memoryProfileStore.ensure(handle);
}

describe("profileStore.update — avatar URL validation", () => {
  it("accepts an https URL", async () => {
    await seed("ken");
    const updated = await memoryProfileStore.update("ken", {
      avatarUrl: "https://cdn.example.com/a.png",
    });
    expect(updated!.avatarUrl).toBe("https://cdn.example.com/a.png");
  });

  it("rejects a javascript: scheme (dropped to empty)", async () => {
    await seed("ken");
    const updated = await memoryProfileStore.update("ken", {
      avatarUrl: "javascript:alert(1)",
    });
    expect(updated!.avatarUrl).toBeUndefined();
  });
});

describe("profileStore.softDeleteForCaller + getHandleByUserId", () => {
  it("clears editable fields but keeps the handle row", async () => {
    await memoryProfileStore.createOwned("ken", "user-abc");
    await memoryProfileStore.update("ken", {
      displayName: "Ken",
      bio: "bye",
      homeCity: "London",
      avatarUrl: "https://cdn.test/ken.jpg",
    });
    const cleared = await memoryProfileStore.softDeleteForCaller("ken", "user-abc");
    expect(cleared.status).toBe("deleted");
    if (cleared.status !== "deleted") throw new Error("Expected profile deletion.");
    expect(cleared.profile.handle).toBe("ken");
    expect(cleared.profile.userId).toBe("user-abc");
    expect(cleared.profile.displayName).toBeUndefined();
    expect(cleared.profile.bio).toBeUndefined();
    expect(cleared.profile.homeCity).toBeUndefined();
    expect(cleared.profile.avatarUrl).toBeUndefined();
  });

  it("soft-deletes a profile with a cover and clears its full image state", async () => {
    const profile = await memoryProfileStore.createOwned("ken", "user-abc");
    const firstGeneration = "11111111-1111-4111-8111-111111111111";
    await memoryProfileStore.setOwnedImage("ken", "cover", {
      objectKey: profileImageServingKey("cover", profile.id, firstGeneration),
      generation: firstGeneration,
      moderationState: "approved",
    });
    expect(
      await memoryProfileStore.reportOwnedImage(
        "ken",
        "cover",
        "unsafe",
        "reporter-one",
      ),
    ).toBe(true);
    expect(await memoryProfileStore.moderateOwnedImage("ken", "cover", "hide", "terrorism")).toBe(
      true,
    );

    const deleted = await memoryProfileStore.softDeleteForCaller("ken", "user-abc");
    expect(deleted.status).toBe("deleted");
    if (deleted.status !== "deleted") throw new Error("Expected profile deletion.");
    expect(profileImageState(deleted.profile, "cover")).toEqual({});
    expect(await memoryProfileStore.moderateOwnedImage("ken", "cover", "restore")).toBe(
      false,
    );
  });
});
