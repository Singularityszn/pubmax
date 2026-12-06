import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const existing = {
  user_id: "user-1",
  date_of_birth: "2015-02-03",
  full_name: null,
  sex: null,
  created_at: "2026-07-29T10:00:00.000Z",
  updated_at: "2026-07-29T10:00:00.000Z",
};

const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/profileStore", () => ({
  profileStore: () => ({
    getByUserId: async () => ({ id: "profile-1", handle: "night_owl" }),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => false,
  requireSupabaseAdmin: () => {
    function write(
      mode: "insert" | "update" | "upsert",
      row: Record<string, unknown>,
    ) {
      const filters: [string, unknown][] = [];
      const query = {
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return query;
        },
        select() {
          return query;
        },
        async limit() {
          const current = state.rows.find((entry) => entry.user_id === row.user_id);
          if (mode === "insert" && current) {
            return {
              data: null,
              error: { message: "Duplicate user_id", code: "23505" },
            };
          }
          if (
            mode === "update" &&
            (!current || filters.some(([column, value]) => current[column] !== value))
          ) {
            return { data: [], error: null };
          }
          const stored = { ...current, ...row };
          state.rows = [...state.rows.filter((entry) => entry !== current), stored];
          return { data: [stored], error: null };
        },
      };
      return query;
    }
    return {
      from: () => ({
        select: () => ({
          eq: (_column: string, userId: string) => ({
            limit: async () => ({
              data: state.rows.filter((row) => row.user_id === userId),
              error: null,
            }),
          }),
        }),
        insert: (row: Record<string, unknown>) => write("insert", row),
        update: (row: Record<string, unknown>) => write("update", row),
        upsert: (row: Record<string, unknown>) => write("upsert", row),
      }),
    };
  },
}));

import { supabasePrivateIdentityStore } from "@/lib/privateIdentityStore";

beforeEach(() => {
  state.rows = [];
  vi.setSystemTime(new Date("2026-11-09T12:00:00Z"));
});

afterEach(() => vi.useRealTimers());

describe("Supabase private identity updates", () => {
  it("preserves stored date of birth during optional-field edits", async () => {
    state.rows = [{ ...existing }];

    await expect(
      supabasePrivateIdentityStore.updateDetails("user-1", {
        fullName: "Night Owl",
      }),
    ).resolves.toMatchObject({
      dateOfBirth: "2015-02-03",
      fullName: "Night Owl",
    });
    expect(state.rows[0]).toMatchObject({
      user_id: "user-1",
      date_of_birth: "2015-02-03",
      full_name: "Night Owl",
    });
  });

  it("changes and clears the private date", async () => {
    state.rows = [{ ...existing }];
    await supabasePrivateIdentityStore.updateDetails("user-1", { dateOfBirth: "1990-01-01" });
    expect((await supabasePrivateIdentityStore.read("user-1"))?.dateOfBirth).toBe("1990-01-01");
    await supabasePrivateIdentityStore.updateDetails("user-1", { dateOfBirth: null });
    expect(state.rows[0]).toMatchObject({ date_of_birth: null });
    expect(await supabasePrivateIdentityStore.read("user-1")).not.toHaveProperty("dateOfBirth");
  });

  it("creates the identity row with no date of birth for an account that has none", async () => {
    // A handle claimed through the early path has no row. The first details
    // save makes one, and it asks for no date of birth.
    expect(state.rows).toHaveLength(0);

    await expect(
      supabasePrivateIdentityStore.updateDetails("user-1", {
        fullName: "Karan Founder",
      }),
    ).resolves.toMatchObject({ fullName: "Karan Founder" });
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({ user_id: "user-1", full_name: "Karan Founder" });
    expect(state.rows[0]).not.toHaveProperty("date_of_birth");
    const stored = await supabasePrivateIdentityStore.read("user-1");
    expect(stored).toMatchObject({ fullName: "Karan Founder" });
    expect(stored).not.toHaveProperty("dateOfBirth");
  });
});
