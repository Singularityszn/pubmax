import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return {
    ...actual,
    callerUserId: async () => authState.userId,
  };
});

import { requireLinkedActor } from "@/lib/messageAuth";
import { memoryProfileStore, __resetMemoryProfiles } from "@/lib/profileStore";

beforeEach(() => {
  authState.userId = null;
  __resetMemoryProfiles();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("requireLinkedActor (Wave I2)", () => {
  it("401s without a JWT", async () => {
    const gate = await requireLinkedActor(new Request("http://localhost"), "ken");
    expect(gate).toEqual({
      ok: false,
      status: 401,
      error: "Sign in to message.",
    });
  });

  it("returns the linked handle when JWT owns a profile", async () => {
    await memoryProfileStore.createOwned("ken", "user-ken");
    authState.userId = "user-ken";
    const gate = await requireLinkedActor(new Request("http://localhost"), "mallory");
    expect(gate).toEqual({ ok: true, handle: "ken", userId: "user-ken" });
  });

  it("refuses an asserted handle when the linked-profile lookup is unavailable", async () => {
    await memoryProfileStore.createOwned("ken", "user-ken");
    authState.userId = "user-ken";
    const lookup = vi.spyOn(memoryProfileStore, "getHandleByUserId").mockRejectedValueOnce(new Error("profile store unavailable"));

    const gate = await requireLinkedActor(new Request("http://localhost"), "mallory");

    expect(lookup).toHaveBeenCalledWith("user-ken");
    expect(gate).toMatchObject({ ok: false, status: 503 });
    expect(gate).not.toHaveProperty("handle");
  });
});
