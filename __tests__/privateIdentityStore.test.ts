import { beforeEach, describe, expect, it } from "vitest";

import {
  __resetMemoryIdentityHandles,
  memoryIdentityHandleStore,
} from "@/lib/identityHandleStore";
import {
  __resetMemoryPrivateIdentities,
  memoryPrivateIdentityStore,
} from "@/lib/privateIdentityStore";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";

beforeEach(() => {
  __resetMemoryIdentityHandles();
  __resetMemoryPrivateIdentities();
  __resetMemoryProfiles();
});

describe("private identity store", () => {
  it("claims a handle and writes no identity row", async () => {
    await expect(
      memoryPrivateIdentityStore.completeOnboarding({
        userId: "user-1",
        handle: "night_owl",
      }),
    ).resolves.toMatchObject({ ok: true, handle: "night_owl" });
    await expect(
      memoryIdentityHandleStore.resolve("night_owl"),
    ).resolves.toMatchObject({ currentHandle: "night_owl" });
    await expect(memoryPrivateIdentityStore.read("user-1")).resolves.toBeNull();
  });

  it("creates the identity row on a first save with no date of birth", async () => {
    // A handle claimed through the early path has a profile and no private
    // identity row. The save makes one; it asks for nothing else.
    await memoryProfileStore.createOwned("early_claimer", "user-claim-path");
    await expect(
      memoryPrivateIdentityStore.read("user-claim-path"),
    ).resolves.toBeNull();

    await expect(
      memoryPrivateIdentityStore.updateDetails("user-claim-path", {
        fullName: "Karan Founder",
      }),
    ).resolves.toMatchObject({ fullName: "Karan Founder" });
    const stored = await memoryPrivateIdentityStore.read("user-claim-path");
    expect(stored).toMatchObject({ fullName: "Karan Founder" });
    expect(stored).not.toHaveProperty("dateOfBirth");
  });

  it("refuses a save from an account with no profile", async () => {
    await expect(
      memoryPrivateIdentityStore.updateDetails("user-no-profile", {
        fullName: "Nobody",
      }),
    ).resolves.toBeNull();
    await expect(
      memoryPrivateIdentityStore.read("user-no-profile"),
    ).resolves.toBeNull();
  });

  it("updates optional private fields without changing ownership", async () => {
    await memoryPrivateIdentityStore.completeOnboarding({
      userId: "user-1",
      handle: "night_owl",
    });
    await memoryPrivateIdentityStore.updateDetails("user-1", { fullName: "Old Name" });
    await expect(
      memoryPrivateIdentityStore.updateDetails("user-1", {
        fullName: "Night Owl",
        sex: "female",
      }),
    ).resolves.toMatchObject({
      fullName: "Night Owl",
      sex: "female",
    });
  });
});
