import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, failWrites: false }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => true,
  requiresSupabaseStore: () => false,
  requireSupabaseAdmin: () => ({
    from(table: string) {
      const predicates: ((row: Row) => boolean)[] = [];
      let update: Row | undefined;
      let start = 0;
      let end = 999;
      function result(single = false) {
        if (update && db.failWrites) return { data: null, error: { message: "write unavailable" } };
        const rows = (db.tables[table] ?? []).filter((row) => predicates.every((predicate) => predicate(row))).slice(start, end + 1);
        if (update) rows.forEach((row) => Object.assign(row, structuredClone(update)));
        return { data: single ? structuredClone(rows[0] ?? null) : structuredClone(rows), error: null };
      }
      function value(row: Row, key: string): unknown {
        if (key.startsWith("payload->>")) return (row.payload as Row)[key.slice(10)];
        if (key.startsWith("plans.")) return (row.plans as Row)[key.slice(6)];
        return row[key];
      }
      const query: Record<string, unknown> = {
        select: () => query,
        update: (next: Row) => { update = next; return query; },
        eq: (key: string, expected: unknown) => {
          predicates.push((row) => key === "options" ? JSON.stringify(row.options) === expected : value(row, key) === expected);
          return query;
        },
        is: (key: string, expected: unknown) => {
          predicates.push((row) => value(row, key) === expected);
          return query;
        },
        order: () => query,
        range: (from: number, to: number) => { start = from; end = to; return query; },
        maybeSingle: async () => result(true),
        then: (resolve: (response: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return query;
    },
  }),
}));

import { readPlanShortlist } from "@/lib/planShortlistStore";
import type { ShortlistOption } from "@/lib/planShortlist";

const kickoff = "2026-06-30T18:00:00.000Z";
const changedKickoff = "2026-06-30T20:00:00.000Z";
const title = "Example Athletic v Sample United";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-30T12:00:00Z"));
  db.failWrites = false;
  db.tables = {
    plan_shortlists: [{
      plan_id: "plan-a", organiser_id: "host-a", expires_at: "2026-07-01T04:00:00Z",
      options: [{ venueId: "venue-a", venueName: "Pub A", lat: 51.5, lng: -0.1, listedPint: null, reasons: [],
        screening: { fixture: { key: "a".repeat(64), title, kickoff, source: { label: "Test", url: "https://example.invalid" } }, confirmedAt: "2026-06-29T12:00:00Z" },
      } satisfies ShortlistOption],
      confirmed: { venueId: "venue-a", startTime: kickoff }, votes: { "guest-a": "venue-a" },
      plans: { invite_token: "invite-a", social_owner_account_id: null },
    }],
    operator_proposals: [{ id: "proposal-a", venue_id: "venue-a", created_at: "2026-06-29T12:00:00Z", type: "event", status: "accepted", payload: { screening: "a".repeat(64) } }],
    whats_on_listings: [{
      id: "sport-fixture-fd-durable", kind: "sport", city: "london",
      payload: { id: "sport-fixture-fd-durable", kind: "sport", title, startsAt: changedKickoff, placeName: "Pub A",
        source: { label: "Test", url: "https://example.invalid" }, observedAt: "2026-06-30T12:00:00Z", confidence: "derived" },
    }],
    whats_on_listing_generations: [{ kind: "sport", generated_at: "2026-06-30T12:00:00Z" }],
  };
});
afterEach(() => vi.useRealTimers());

it("retains a durable schedule warning across later reads without losing votes or confirmation", async () => {
  expect(await readPlanShortlist("plan-a")).toMatchObject({ status: "found", view: {
    screeningChanged: true, screeningScheduleChange: { kickoff: changedKickoff },
  } });
  expect(db.tables.plan_shortlists?.[0]).toMatchObject({
    options: [{ screening: { scheduleChange: { kickoff: changedKickoff } } }],
    votes: { "guest-a": "venue-a" }, confirmed: { venueId: "venue-a", startTime: kickoff },
  });
  vi.setSystemTime(new Date("2026-06-30T18:15:00Z"));
  db.tables.whats_on_listings = [];
  expect(await readPlanShortlist("plan-a", "invite-a")).toMatchObject({ status: "found", view: {
    screeningChanged: true, screeningScheduleChange: { kickoff: changedKickoff }, confirmed: { startTime: kickoff },
  } });
});

it("refuses a successful read when the schedule warning cannot be retained", async () => {
  db.failWrites = true;
  expect(await readPlanShortlist("plan-a")).toEqual({ status: "unavailable" });
  expect((db.tables.plan_shortlists?.[0]?.options as ShortlistOption[])[0]?.screening?.scheduleChange).toBeUndefined();
});
