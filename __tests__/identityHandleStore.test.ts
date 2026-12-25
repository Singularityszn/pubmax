import { beforeEach, describe, expect, it, vi } from "vitest";

const rows = vi.hoisted(() => ({
  profile_handle_aliases: [] as Record<string, unknown>[],
  profiles: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => ({
    rpc: () => ({ order: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) }),
  }),
  requireSupabaseAdmin: () => ({
    from: (table: keyof typeof rows) => ({
      select: () => ({
        eq: () => ({
          limit: async () => ({ data: rows[table], error: null }),
        }),
      }),
    }),
  }),
  isSupabaseConfigured: () => true,
}));

import { supabaseIdentityHandleStore } from "@/lib/identityHandleStore";

beforeEach(() => {
  rows.profile_handle_aliases = [];
  rows.profiles = [];
});

describe("Supabase public handle resolution", () => {
  it.each([false, true])("withholds the smoke account with alias: %s", async (alias) => {
    rows.profiles = [{ id: "smoke-id", handle: "pubmaxx_smoke", user_id: "smoke-owner", tombstoned_at: null }];
    if (alias) rows.profile_handle_aliases = [{ profile_id: "smoke-id", is_current: false }];
    await expect(supabaseIdentityHandleStore.resolve(alias ? "old-smoke" : "pubmaxx_smoke")).resolves.toBeNull();
  });

  it.each([false, true])("preserves deleted profile tombstones with alias: %s", async (alias) => {
    rows.profiles = [{ id: "gone-id", handle: "departed", user_id: null, tombstoned_at: "2026-10-23T16:00:00Z" }];
    if (alias) rows.profile_handle_aliases = [{ profile_id: "gone-id", is_current: false }];
    await expect(supabaseIdentityHandleStore.resolve(alias ? "old-name" : "departed")).resolves.toMatchObject({
      profileId: "gone-id", currentHandle: "departed", redirect: false, status: "gone",
    });
  });
});
