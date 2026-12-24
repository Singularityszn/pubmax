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

  describe("a person's own plan visits", () => {
    const route = (...venues: string[]) => venues.map((venueId, position) => ({ venueId, venueName: `The ${venueId}`, position }));
    const plan = (planId: string, revision: number, ...venues: string[]) => ({
      plan_id: planId, completed_at: "2026-11-02T12:00:00Z", route_revision: revision,
      route_snapshot: route(...venues), qualifying_arrival_stop_position: 0,
    });
    let next = 0;
    const arrival = (planId: string, seat: string | null, position: number, extra: Record<string, unknown> = {}) => ({
      id: id(next++), plan_id: planId, actor_member_id: seat, type: "arrived", stop_position: position,
      venue_id: null, route_revision: null, created_at: "2026-11-01T20:00:00Z", ...extra,
    });
    const visits = async (user: string) => (await defaultPassportDeps().plans(user)).map((row) => `${row.venueId} ${row.date}`);

    it("counts only the person who checked in, on the day they did", async () => {
      database.tables.plans = [{ id: "night", owner_user_id: "host" }];
      database.tables.plan_crew_members = [
        { id: "seat-host", plan_id: "night", user_id: "host" },
        { id: "seat-mate", plan_id: "night", user_id: "mate" },
      ];
      database.tables.plan_completions = [plan("night", 2, "swan", "crown", "anchor")];
      database.tables.plan_actions = [
        arrival("night", "seat-mate", 0, { venue_id: "swan", route_revision: 2 }),
        arrival("night", "seat-mate", 1, { venue_id: "crown", route_revision: 2, type: "skipped" }),
        arrival("night", null, 2, { venue_id: "anchor", route_revision: 2 }),
      ];
      expect(await visits("mate")).toEqual(["swan 2026-11-01"]);
      expect(await visits("host")).toEqual([]);
    });

    it("keeps an old check-in only where the route it was made on is proved", async () => {
      const plans = ["never-edited", "accepted", "beaconed", "unknown"];
      database.tables.plan_crew_members = plans.map((planId) => ({ id: `seat-${planId}`, plan_id: planId, user_id: "owner" }));
      database.tables.plan_completions = [
        plan("never-edited", 1, "swan"),
        plan("accepted", 3, "crown", "anchor"),
        plan("beaconed", 2, "bell", "plough"),
        plan("unknown", 2, "replacement"),
      ];
      database.tables.plan_route_proposals = [
        { id: id(0), plan_id: "accepted", status: "accepted", expected_route_revision: 1, decided_at: "2026-11-01T18:00:00Z" },
        { id: id(1), plan_id: "accepted", status: "accepted", expected_route_revision: 2, decided_at: "2026-11-01T20:30:00Z" },
        { id: id(2), plan_id: "unknown", status: "rejected", expected_route_revision: 1, decided_at: "2026-11-01T18:00:00Z" },
      ];
      database.tables.plan_actions = [
        arrival("never-edited", "seat-never-edited", 0),
        arrival("accepted", "seat-accepted", 0),
        arrival("accepted", "seat-accepted", 1, { created_at: "2026-11-01T21:00:00Z" }),
        arrival("beaconed", "seat-mate", 0, { venue_id: "bell", route_revision: 2 }),
        arrival("beaconed", "seat-beaconed", 1, { created_at: "2026-11-01T21:00:00Z" }),
        arrival("unknown", "seat-unknown", 0),
      ];
      expect((await visits("owner")).sort()).toEqual(["anchor 2026-11-01", "plough 2026-11-01", "swan 2026-11-01"]);
    });

    it("leaves a swapped-out pub's visit with that pub", async () => {
      database.tables.plan_crew_members = [{ id: "seat", plan_id: "night", user_id: "owner" }];
      database.tables.plan_completions = [plan("night", 2, "replacement")];
      database.tables.plan_actions = [arrival("night", "seat", 0, { venue_id: "swapped-out", route_revision: 1 })];
      expect(await visits("owner")).toEqual(["swapped-out 2026-11-01"]);
    });

    it("reads every page of seats and check-ins, and fails on a missing page", async () => {
      const plans = Array.from({ length: 201 }, (_, i) => `plan-${id(i)}`);
      database.tables.plan_crew_members = plans.map((planId, i) => ({ id: id(i), plan_id: planId, user_id: "owner" }));
      database.tables.plan_completions = plans.map((planId, i) => plan(planId, 1, `a-${i}`, `b-${i}`, `c-${i}`));
      database.tables.plan_actions = plans.flatMap((planId, i) => [0, 1, 2].map((position) => arrival(planId, id(i), position)));
      expect(new Set(await visits("owner")).size).toBe(603);
      database.failAfterPage = true;
      await expect(visits("owner")).rejects.toThrow("page unavailable");
    });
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
