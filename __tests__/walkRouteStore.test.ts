import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Supabase backend runs against an in-memory fluent mock of the admin
// client (no network).

import {
  __resetWalkRouteStore,
  supabaseWalkRouteStore,
  walkRouteStore,
} from "@/lib/walkRouteStore";
import type { LngLat } from "@/lib/walkRoute";

const KEY = "-0.1005,51.5136>-0.0975,51.5142";
const GEOM: LngLat[] = [
  [-0.1005, 51.5136],
  [-0.099, 51.5139],
  [-0.0975, 51.5142],
];

type Row = { leg_key: string; coordinates: unknown; expires_at: string };

const db = vi.hoisted(() => ({
  rows: [] as Row[],
  failGet: false,
  failPut: false,
}));

vi.mock("@/lib/supabase", () => {
  function makeQuery() {
    let key = "";
    let freshnessCutoff = "";
    const query: Record<string, unknown> = {
      select() {
        return query;
      },
      eq(_col: string, value: string) {
        key = value;
        return query;
      },
      gt(_col: string, value: string) {
        freshnessCutoff = value;
        return query;
      },
      maybeSingle() {
        if (db.failGet) return Promise.resolve({ data: null, error: { message: "read boom" } });
        const row = db.rows.find(
          (r) => r.leg_key === key && Date.parse(r.expires_at) > Date.parse(freshnessCutoff),
        );
        return Promise.resolve({ data: row ?? null, error: null });
      },
      upsert(row: Row) {
        if (db.failPut) return Promise.resolve({ error: { message: "write boom" } });
        const existing = db.rows.findIndex((r) => r.leg_key === row.leg_key);
        if (existing >= 0) db.rows[existing] = row;
        else db.rows.push(row);
        return Promise.resolve({ error: null });
      },
    };
    return query;
  }
  return {
    requireSupabaseAdmin: () => ({ from: () => makeQuery() }),
    isSupabaseConfigured: () => true,
  };
});

beforeEach(() => {
  db.rows = [];
  db.failGet = false;
  db.failPut = false;
  __resetWalkRouteStore();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("supabaseWalkRouteStore", () => {
  it("upserts then reads back a fresh leg", async () => {
    await supabaseWalkRouteStore.putLeg(KEY, GEOM);
    expect(db.rows).toHaveLength(1);
    expect(await supabaseWalkRouteStore.getLeg(KEY)).toEqual(GEOM);
  });

  it("never answers with a leg routed before ferries were ruled out", async () => {
    db.rows.push({ leg_key: KEY, coordinates: GEOM, expires_at: "2999-01-01T00:00:00Z" });
    expect(await walkRouteStore().getLeg(KEY)).toBeNull();
    await walkRouteStore().putLeg(KEY, GEOM);
    expect(await walkRouteStore().getLeg(KEY)).toEqual(GEOM);
  });

  it("filters out an expired row on read", async () => {
    db.rows.push({ leg_key: KEY, coordinates: GEOM, expires_at: "2000-01-01T00:00:00Z" });
    expect(await supabaseWalkRouteStore.getLeg(KEY)).toBeNull();
  });

  it("treats a read error as a cache miss and a write error as a no-op", async () => {
    db.failGet = true;
    expect(await supabaseWalkRouteStore.getLeg(KEY)).toBeNull();
    db.failGet = false;
    db.failPut = true;
    await expect(supabaseWalkRouteStore.putLeg(KEY, GEOM)).resolves.toBeUndefined();
  });
});
