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

import { evidenceCoverKeys } from "@/lib/profileCoverCleanup.server";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("cover evidence keys", () => {
  const evidenceRead = (result: { data: unknown; error: unknown }) => {
    const query = { select: () => query, eq: () => query, order: () => query, limit: async () => result };
    state.from.mockReturnValue(query);
  };

  it("refuses when the evidence table exists but cannot be read", async () => {
    evidenceRead({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });

    await expect(evidenceCoverKeys("profile-id")).rejects.toThrow("statement timeout");
  });
});
