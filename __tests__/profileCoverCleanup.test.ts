import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  getById: vi.fn(),
  getByHandle: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/storeBackend", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/storeBackend")>(),
  admin: () => ({ rpc: state.rpc }),
}));
vi.mock("@/lib/profileStore", () => ({
  profileStore: () => ({ getById: state.getById, getByHandle: state.getByHandle }),
}));

import { replaceOwnerCover } from "@/lib/profileCoverCleanup.server";
import type { ProfileRecord } from "@/lib/profileStore";

const profile = { id: "profile-id", handle: "old-handle" } as ProfileRecord;
const image = { objectKey: "new-cover", generation: "new-generation", moderationState: "approved" as const };

beforeEach(() => {
  vi.resetAllMocks();
});

describe("cover replacement", () => {
  it("returns the renamed profile after a committed replacement", async () => {
    const renamed = { ...profile, handle: "new-handle", coverObjectKey: image.objectKey };
    state.rpc.mockResolvedValue({ data: { preserve_object: true }, error: null });
    state.getById.mockResolvedValue(renamed);
    state.getByHandle.mockResolvedValue(null);

    await expect(replaceOwnerCover(profile, image)).resolves.toEqual({ profile: renamed, preserveObject: true });
    expect(state.getById).toHaveBeenCalledWith(profile.id);
  });

  it("does not report a committed replacement as a rejected write when the profile is missing", async () => {
    state.rpc.mockResolvedValue({ data: { preserve_object: false }, error: null });
    state.getById.mockResolvedValue(null);
    state.getByHandle.mockResolvedValue(null);

    await expect(replaceOwnerCover(profile, image)).rejects.toThrow();
  });

  it("returns null when the database rejects the replacement", async () => {
    state.rpc.mockResolvedValue({ data: null, error: null });

    await expect(replaceOwnerCover(profile, image)).resolves.toBeNull();
  });
});
