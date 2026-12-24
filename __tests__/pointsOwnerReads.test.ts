import { afterEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  failAfterPage: false,
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => true,
    requireSupabaseAdmin: () => ({
      from: (table: string) => ({
        select: (_columns: string, options?: { count?: string; head?: boolean }) => {
          const predicates: Array<(row: Record<string, unknown>) => boolean> = [];
          let limit = 200;
          let after = false;
          const query = {
            eq(key: string, value: unknown) {
              predicates.push((row) => row[key] === value);
              return query;
            },
            in(key: string, values: unknown[]) {
              predicates.push((row) => values.includes(row[key]));
              return query;
            },
            gt(key: string, value: string | number) {
              after = true;
              predicates.push((row) => typeof value === "number"
                ? Number(row[key]) > value : String(row[key]) > value);
              return query;
            },
            order() { return query; },
            limit(value: number) { limit = Math.min(value, 200); return query; },
            then(resolve: (result: unknown) => unknown) {
              if (after && database.failAfterPage) {
                return Promise.resolve({ data: null, error: { message: "page unavailable" }, count: null }).then(resolve);
              }
              const all = (database.tables[table] ?? [])
                .filter((row) => predicates.every((predicate) => predicate(row)))
                .sort((a, b) => typeof a.id === "number"
                  ? Number(a.id) - Number(b.id) : String(a.id).localeCompare(String(b.id)));
              return Promise.resolve({
                data: options?.head ? null : all.slice(0, limit),
                error: null,
                count: options?.count === "exact" ? all.length : null,
              }).then(resolve);
            },
          };
          return query;
        },
      }),
    }),
  };
});

import { diaryStore } from "@/lib/diaryStore";
import { defaultPassportDeps } from "@/lib/profilePassport.server";
import { venueCorrectionsStore } from "@/lib/venueCorrectionsStore";
import { venueSubmissionStore } from "@/lib/venueSubmissionStore";
import { ratingsStore } from "@/lib/ratingsStore";
import { nearbyVisitStore } from "@/lib/nearbyVisitStore";

const id = (value: number) => String(value).padStart(8, "0");

afterEach(() => {
  database.tables = {};
  database.failAfterPage = false;
});

describe("complete server owner reads for points", () => {
  it("reads every nearby proof for only its account and fails on an incomplete read", async () => {
    database.tables.nearby_visits = [
      ...Array.from({ length: 201 }, (_, i) => ({ id: id(i), user_id: "owner", venue_id: id(i), checked_at: "2026-11-15T20:00:00Z" })),
      { id: id(202), user_id: "other", venue_id: "other-pub", checked_at: "2026-11-15T20:00:00Z" },
    ];
    expect(await nearbyVisitStore().list("owner")).toHaveLength(201);
    expect(await nearbyVisitStore().list("other")).toEqual([{ venueId: "other-pub", checkedAt: "2026-11-15T20:00:00Z" }]);
    database.failAfterPage = true;
    await expect(nearbyVisitStore().list("owner")).rejects.toThrow("page unavailable");
  });

  it("counts distinct reviewed drinks across historic handles and all result pages", async () => {
    database.tables.profile_handle_aliases = [
      { id: id(0), profile_id: "owner", handle: "old_reviewer", is_current: false },
      { id: id(1), profile_id: "owner", handle: "new_reviewer", is_current: true },
    ];
    database.tables.drink_ratings = [
      ...Array.from({ length: 201 }, (_, i) => ({
        id: id(i), handle: "old_reviewer", drink_ref: `drink-${i}`,
      })),
      { id: id(201), handle: "new_reviewer", drink_ref: "drink-0" },
      { id: id(202), handle: "new_reviewer", drink_ref: "new-drink" },
      { id: id(203), handle: "another_reviewer", drink_ref: "other-drink" },
    ];
    database.tables.venue_ratings = [
      { id: id(0), handle: "new_reviewer", venue_id: "venue-a" },
    ];

    expect(await ratingsStore().countDrinkReviews("new_reviewer")).toBe(202);
    expect(await ratingsStore().countDrinkReviews("old_reviewer")).toBe(202);
    expect(await ratingsStore().countDrinkReviews("another_reviewer")).toBe(1);
    expect(await ratingsStore().countDrinkReviews("no_reviews")).toBe(0);

    database.failAfterPage = true;
    await expect(ratingsStore().countDrinkReviews("new_reviewer")).rejects.toThrow("page unavailable");
  });

  it("includes the checked-in stops of owned and joined completed plans beyond 200, once each", async () => {
    database.tables.plan_crew_members = Array.from({ length: 201 }, (_, i) => ({
      id: id(i), user_id: "owner", plan_id: `joined-${id(i)}`,
    }));
    database.tables.plans = [
      { id: "joined-00000000", owner_user_id: "owner" },
      { id: "owned", owner_user_id: "owner" },
      { id: "pending", owner_user_id: "owner" },
      { id: "other", owner_user_id: "other" },
    ];
    database.tables.plan_completions = [
      ...Array.from({ length: 201 }, (_, i) => ({ id: id(i), plan_id: `joined-${id(i)}`, completed_at: "2026-11-01T12:00:00Z", route_revision: 2, qualifying_arrival_stop_position: 0 })),
      { id: "owned", plan_id: "owned", completed_at: "2026-11-01T12:00:00Z", route_revision: 2, qualifying_arrival_stop_position: null },
      { id: "other", plan_id: "other", completed_at: "2026-11-01T12:00:00Z", route_revision: 2, qualifying_arrival_stop_position: 0 },
    ];
    database.tables.plan_stops = database.tables.plan_completions.flatMap((plan, i) =>
      Array.from({ length: 3 }, (_, j) => ({
        id: i * 3 + j, plan_id: plan.plan_id, venue_id: `pub-${i}-${j}`, venue_name: "A pub", position: j,
      })),
    );
    const arrived = { type: "arrived", route_revision: 2 };
    database.tables.plan_actions = [
      ...Array.from({ length: 201 }, (_, i) => ({ ...arrived, id: id(i), plan_id: `joined-${id(i)}`, stop_position: 1, venue_id: `pub-${i}-1` })),
      { ...arrived, id: id(201), plan_id: "owned", stop_position: 0, venue_id: null },
      { ...arrived, id: id(202), plan_id: "owned", stop_position: 1, venue_id: "pub-swapped-out" },
      { ...arrived, id: id(203), plan_id: "owned", stop_position: 1, venue_id: null, route_revision: 1 },
      { ...arrived, id: id(204), plan_id: "owned", stop_position: 2, venue_id: "pub-201-2", type: "skipped" },
    ];
    const sightings = await defaultPassportDeps().plans("owner");
    expect(sightings).toHaveLength(403);
    expect(new Set(sightings.map((row) => row.venueId)).size).toBe(403);
    expect(sightings.filter((row) => row.venueId.startsWith("pub-200-")).map((row) => row.venueId)).toEqual(["pub-200-0", "pub-200-1"]);
    expect(sightings.filter((row) => row.venueId.startsWith("pub-201-")).map((row) => row.venueId)).toEqual(["pub-201-0"]);
    expect(sightings.some((row) => row.venueId === "pub-202-0")).toBe(false);
  });

  it("returns every diary entry and refuses a partial diary as ready", async () => {
    database.tables.diary_entries = Array.from({ length: 1001 }, (_, i) => ({
      id: id(i), owner_user_id: "owner", venue_id: `pub-${i}`, venue_name: "A pub",
      visited_on: "2026-11-01", created_at: "2026-11-01T12:00:00Z", rating: null,
      review: "", usual_drink: "", with_names: "", visibility: "private",
    }));
    const result = await diaryStore().listForOwner("owner");
    expect(result.status).toBe("ready");
    expect(result.entries).toHaveLength(1001);
    database.failAfterPage = true;
    expect(await diaryStore().listForOwner("owner")).toEqual({ status: "degraded", entries: [] });
  });

  it("counts accepted and resolved rows before provider display limits", async () => {
    database.tables.venue_submissions = Array.from({ length: 301 }, (_, i) => ({
      id: id(i), owner_user_id: i === 300 ? "other" : "owner", status: i < 250 ? "accepted" : "pending",
    }));
    database.tables.venue_corrections = Array.from({ length: 401 }, (_, i) => ({
      id: id(i), owner_user_id: i === 400 ? "other" : "owner", status: i < 350 ? "resolved" : "open",
    }));
    expect(await venueSubmissionStore().countAcceptedForOwner("owner")).toBe(250);
    expect(await venueCorrectionsStore().countResolvedForOwner("owner")).toBe(350);
  });
});
