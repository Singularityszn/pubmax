// The Supabase half of lib/occupancyStore.ts against a PostgREST-shaped mock.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { supabaseOccupancyStore, __resetMemoryOccupancyReports } from "@/lib/occupancyStore";
import { defined } from "@/__tests__/helpers/defined";

type Row = Record<string, unknown>;

const NOW = Date.parse("2026-08-16T18:00:00.000Z");

const rows: Row[] = [];
const selectsSeen: string[] = [];

/** A PostgREST-shaped query builder: chainable and thenable. */
function builder(source: Row[]) {
  const filters: ((row: Row) => boolean)[] = [];
  let limit = Infinity;
  let descBy: string | null = null;

  const settle = () => {
    let data = source.filter((row) => filters.every((keep) => keep(row)));
    const column = descBy;
    if (column) {
      data = [...data].sort((a, b) =>
        String(b[column]).localeCompare(String(a[column])),
      );
    }
    return { data: data.slice(0, limit), error: null };
  };

  const api = {
    select(columns: string) {
      selectsSeen.push(columns);
      return api;
    },
    eq(column: string, value: unknown) {
      filters.push((row) => row[column] === value);
      return api;
    },
    is(column: string, value: unknown) {
      filters.push((row) => (row[column] ?? null) === value);
      return api;
    },
    gte(column: string, value: string) {
      filters.push((row) => String(row[column]) >= value);
      return api;
    },
    order(column: string) {
      descBy = column;
      return api;
    },
    limit(count: number) {
      limit = count;
      return api;
    },
    then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
      return Promise.resolve(settle()).then(resolve, reject);
    },
  };
  return api;
}

const admin = {
  from() {
    return {
      select(columns: string) {
        return builder(rows).select(columns);
      },
      insert(row: Row) {
        rows.push({ ...row, hidden_at: null, report_count: 0, report_reason: null });
        return {
          select(columns: string) {
            return builder([defined(rows[rows.length - 1])]).select(columns);
          },
        };
      },
      update(patch: Row) {
        const touched: Row[] = [];
        return {
          eq(column: string, value: unknown) {
            for (const row of rows) {
              if (row[column] === value) {
                Object.assign(row, patch);
                touched.push(row);
              }
            }
            return {
              select(columns: string) {
                return builder(touched).select(columns);
              },
            };
          },
        };
      },
    };
  },
};

vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => true,
  requireSupabaseAdmin: () => admin,
}));

function seed(level: string, minutesAgo: number, reporter: string, extra: Row = {}) {
  rows.push({
    id: `report-${rows.length + 1}`,
    venue_id: "venue-1",
    reported_at: new Date(NOW - minutesAgo * 60 * 1000).toISOString(),
    level,
    reporter_user_id: reporter,
    source: "crowd",
    hidden_at: null,
    report_count: 0,
    report_reason: null,
    ...extra,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  rows.length = 0;
  selectsSeen.length = 0;
  __resetMemoryOccupancyReports();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("supabaseOccupancyStore", () => {
  it("updates a retake inside 15 minutes instead of stacking", async () => {
    const first = await supabaseOccupancyStore.report({
      venueId: "venue-1",
      level: "empty",
      reporterUserId: "user-a",
    });
    vi.setSystemTime(NOW + 5 * 60 * 1000);
    const second = await supabaseOccupancyStore.report({
      venueId: "venue-1",
      level: "full",
      reporterUserId: "user-a",
    });

    expect(second.id).toBe(first.id);
    expect(rows).toHaveLength(1);
    expect(defined(rows[0]).level).toBe("full");
  });

  it("keeps a hidden row out of the row cap rather than filtering after it", async () => {
    seed("full", 2, "user-a", { hidden_at: new Date(NOW).toISOString() });
    seed("empty", 4, "user-b");

    const reading = await supabaseOccupancyStore.readNow("venue-1");

    expect(reading.now).toBe("empty");
    expect(reading.reportersLast90).toBe(1);
    expect(selectsSeen.every((s) => s.includes("hidden_at"))).toBe(true);
  });
});
