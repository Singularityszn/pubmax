import { describe, expect, it, vi } from "vitest";

// LIB-S4: PostgREST answers at most max-rows (hosted default 1000) per
// response, with or without a Range. The fake below does the same, so an
// unpaged list() sees only the oldest 1000 devices and a broadcast skips the
// rest. The durable list() has to page until a short page comes back.

const POSTGREST_MAX_ROWS = 1000;

const db = vi.hoisted(() => ({
  rows: [] as Array<{ token: string; platform: string; created_at: string; last_seen_at: string; owner_profile_id?: string | null; owner_session_id?: string | null }>,
  ranges: [] as Array<[number, number]>,
  orders: [] as string[],
}));

vi.mock("@/lib/storeBackend", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storeBackend")>();
  return {
    ...actual,
    selectStore: <T,>(_memory: T, supabase: T) => supabase,
    admin: () => ({
      from: (table: string) => {
        if (table !== "push_tokens") throw new Error(`unexpected table ${table}`);
        let from = 0;
        let to = Number.POSITIVE_INFINITY;
        const chain: Record<string, unknown> = {};
        chain.upsert = (row: Pick<(typeof db.rows)[number], "token" | "platform" | "last_seen_at"> & Partial<(typeof db.rows)[number]>) => {
          const index = db.rows.findIndex((existing) => existing.token === row.token);
          const saved = { created_at: "2026-01-01T00:00:00.000Z", ...db.rows[index], ...row };
          if (index < 0) db.rows.push(saved);
          else db.rows[index] = saved;
          chain.single = async () => ({ data: saved, error: null });
          return chain;
        };
        chain.update = (patch: Partial<(typeof db.rows)[number]>) => ({
          eq: async (_column: string, token: string) => {
            db.rows = db.rows.map((row) => row.token === token ? { ...row, ...patch } : row);
            return { error: null };
          },
        });
        chain.select = () => chain;
        chain.order = (column: string) => {
          db.orders.push(column);
          return chain;
        };
        chain.range = (start: number, end: number) => {
          db.ranges.push([start, end]);
          from = start;
          to = end;
          return chain;
        };
        chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
          Promise.resolve({
            data: db.rows.slice(from, Math.min(to + 1, from + POSTGREST_MAX_ROWS)),
            error: null,
          }).then(resolve, reject);
        return chain;
      },
    }),
  };
});

import { PUSH_TOKEN_PAGE_ROWS, pushTokenStore } from "@/lib/pushTokenStore";

function seed(count: number) {
  db.rows = Array.from({ length: count }, (_, at) => ({
    token: `apns-${String(at).padStart(5, "0")}`,
    platform: at % 2 === 0 ? "ios" : "android",
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, at)).toISOString(),
    last_seen_at: new Date(Date.UTC(2026, 0, 1, 0, 0, at)).toISOString(),
  }));
  db.ranges = [];
  db.orders = [];
}

describe("durable push token list pages past the PostgREST row cap", () => {
  it("returns every device when there are more than 1000", async () => {
    seed(2_345);
    const tokens = await pushTokenStore().list();
    expect(tokens).toHaveLength(2_345);
    expect(new Set(tokens.map((row) => row.token)).size).toBe(2_345);
    expect(tokens.at(-1)?.token).toBe("apns-02344");
    expect(db.ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
  });

  it("asks once more after an exactly full page and stops on the empty one", async () => {
    seed(PUSH_TOKEN_PAGE_ROWS);
    const tokens = await pushTokenStore().list();
    expect(tokens).toHaveLength(PUSH_TOKEN_PAGE_ROWS);
    expect(db.ranges).toEqual([[0, 999], [1000, 1999]]);
  });

  it("orders on a unique tiebreak so offset pages cannot repeat or skip a row", async () => {
    seed(3);
    await pushTokenStore().list();
    expect(db.orders).toEqual(["created_at", "token"]);
  });
});

it("clears durable Plan ownership on a public refresh and can bind a new session", async () => {
  seed(0);
  const input = { token: "test-device", platform: "ios" as const };
  await pushTokenStore().save(input, { profileId: "test-profile", sessionId: "old-session" });
  await pushTokenStore().save(input);
  expect(db.rows).toEqual([expect.objectContaining({
    token: "test-device", owner_profile_id: null, owner_session_id: null,
  })]);
  await pushTokenStore().save(input, { profileId: "test-profile", sessionId: "new-session" });
  expect(db.rows).toEqual([expect.objectContaining({
    token: "test-device", owner_profile_id: "test-profile", owner_session_id: "new-session",
  })]);
});

it("changes durable Plan ownership without inserting public subscriptions", async () => {
  seed(0);
  const owner = { profileId: "test-profile", sessionId: "test-session" };
  await pushTokenStore().setPlanOwner("absent-device", owner);
  expect(await pushTokenStore().list()).toEqual([]);
  await pushTokenStore().save({ token: "test-device", platform: "ios" });
  await pushTokenStore().setPlanOwner("test-device", owner);
  expect(db.rows[0]).toMatchObject({ owner_profile_id: "test-profile", owner_session_id: "test-session" });
  await pushTokenStore().setPlanOwner("test-device", null);
  expect(db.rows[0]).toMatchObject({ owner_profile_id: null, owner_session_id: null });
  expect(await pushTokenStore().list()).toHaveLength(1);
});
