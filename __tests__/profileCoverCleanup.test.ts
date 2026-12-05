import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  getById: vi.fn(),
  getByHandle: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/storeBackend", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/storeBackend")>(),
  admin: () => ({ rpc: state.rpc, from: state.from }),
}));
vi.mock("@/lib/profileStore", () => ({
  profileStore: () => ({ getById: state.getById, getByHandle: state.getByHandle }),
}));

import { evidenceCoverKeys, replaceOwnerCover } from "@/lib/profileCoverCleanup.server";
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

describe("cover evidence keys", () => {
  const evidenceRead = (result: { data: unknown; error: unknown }) => {
    const query = { select: () => query, eq: () => query, order: () => query, range: async () => result };
    state.from.mockReturnValue(query);
  };

  it("finds no evidence before migration 0303 creates the evidence table", async () => {
    evidenceRead({ data: null, error: { code: "PGRST205", message: "Could not find the table 'public.profile_cover_illegal_evidence' in the schema cache" } });

    await expect(evidenceCoverKeys("profile-id")).resolves.toEqual([]);
  });

  it("refuses when the evidence table exists but cannot be read", async () => {
    evidenceRead({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });

    await expect(evidenceCoverKeys("profile-id")).rejects.toThrow("statement timeout");
  });
});
