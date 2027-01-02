import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetWhatsOnListingStore,
  memoryWhatsOnListingStore,
  supabaseWhatsOnListingStore,
  whatsOnListingStore,
} from "@/lib/whatsOnListingStore";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { defined } from "@/__tests__/helpers/defined";

type Row = Record<string, unknown> & { id: string; kind: string };

const MAX_ROWS = vi.hoisted(() => 1_000);

const db = vi.hoisted(() => ({
  rows: [] as Row[],
  generations: [] as Array<{ kind: string; generated_at: string }>,
  failWrite: false,
  failRead: false,
  failKind: "",
  configured: true,
  requiresStore: false,
  boundFilters: [] as string[],
  rowsServed: 0,
}));

// PostgREST's `payload->a->>key` column: the payload's field read as text.
function payloadText(row: Row, field: string): unknown {
  const [path, key] = field.split("->>");
  const [column, ...steps] = defined(path).split("->");
  let value: unknown = row[defined(column)];
  for (const step of steps) value = (value as Record<string, unknown> | undefined)?.[step];
  return key ? (value as Record<string, unknown> | undefined)?.[key] : value;
}

vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => db.configured,
  requiresSupabaseStore: () => db.requiresStore,
  requireSupabaseAdmin: () => ({
    rpc(_name: string, args: { p_kind: string; p_rows: Row[]; p_generated_at: string }) {
      if (db.failWrite) return Promise.resolve({ data: null, error: { message: "write boom" } });
      db.rows = db.rows.filter((row) => row.kind !== args.p_kind);
      db.rows.push(...args.p_rows);
      db.generations = db.generations.filter((row) => row.kind !== args.p_kind);
      db.generations.push({ kind: args.p_kind, generated_at: args.p_generated_at });
      return Promise.resolve({ data: args.p_rows.length, error: null });
    },
    from: (table: string) => ({
      select() {
        if (table === "whats_on_listings") {
          const filters: Array<(row: Row) => boolean> = [];
          let kind = "";
          const query = {
            eq(field: string, value: string) {
              if (field === "kind") kind = value;
              filters.push((row) => (field.includes("->>") ? payloadText(row, field) : row[field]) === value);
              return query;
            },
            neq(field: string, value: string) {
              filters.push((row) => row[field] !== value);
              return query;
            },
            in(field: string, values: string[]) {
              filters.push((row) => values.includes(String(payloadText(row, field))));
              return query;
            },
            gte(field: string, value: string) {
              db.boundFilters.push(`${field}>=${value}`);
              filters.push((row) => String(payloadText(row, field)) >= value);
              return query;
            },
            lt(field: string, value: string) {
              db.boundFilters.push(`${field}<${value}`);
              filters.push((row) => String(payloadText(row, field)) < value);
              return query;
            },
            or(filter: string) {
              db.boundFilters.push(filter);
              const [field, value] = filter.split(/\.is\.null,.+\.lt\./).map((part) => part.replaceAll('"', ""));
              filters.push((row) => {
                const text = payloadText(row, defined(field));
                return text == null || String(text) < defined(value);
              });
              return query;
            },
            order(column: string) {
              return {
                range(from: number, to: number) {
                  if (db.failRead || (kind && db.failKind === kind)) {
                    return Promise.resolve({
                      data: null,
                      error: { message: "read boom" },
                    });
                  }
                  const matching = db.rows
                    .filter((row) => filters.every((keep) => keep(row)))
                    .sort((a, b) => String(a[column]).localeCompare(String(b[column])));
                  // PostgREST's hosted max-rows cap: one response never exceeds it.
                  const page = matching.slice(from, Math.min(to + 1, from + MAX_ROWS));
                  db.rowsServed += page.length;
                  return Promise.resolve({ data: page, error: null });
                },
              };
            },
          };
          return query;
        }
        if (db.failRead) {
          return Promise.resolve({
            data: null,
            error: { message: "read boom" },
          });
        }
        return Promise.resolve({ data: db.generations, error: null });
      },
    }),
  }),
}));

const GENERATED = "2026-08-24T05:30:00.000Z";

function eventRow(id: string, over: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id,
    placeName: "Jazz Cafe",
    kind: "event",
    startsAt: "2026-08-24T19:00:00.000Z",
    endsAt: "2026-08-24T22:00:00.000Z",
    title: "Live jazz",
    source: { label: "Ticketmaster", url: `https://www.ticketmaster.co.uk/event/${id}` },
    observedAt: "2026-08-24T10:00:00.000Z",
    confidence: "listed",
    sourceId: id,
    ...over,
  };
}

beforeEach(() => {
  db.rows = [];
  db.generations = [];
  db.failWrite = false;
  db.failRead = false;
  db.failKind = "";
  db.configured = true;
  db.requiresStore = false;
  db.boundFilters = [];
  db.rowsServed = 0;
  __resetWhatsOnListingStore();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("whatsOnListingStore selection", () => {
  it("answers an unavailable store where a durable store is required and absent", async () => {
    db.configured = false;
    db.requiresStore = true;
    const store = whatsOnListingStore();
    expect(store).not.toBe(memoryWhatsOnListingStore);
    expect(store).not.toBe(supabaseWhatsOnListingStore);
    await expect(store.readAll()).resolves.toEqual({ rows: [], generatedAt: null, failed: true });
  });

  // Playwright's keyless production server runs NODE_ENV=production with
  // PUBMAX_E2E_KEYLESS=1, so requiresSupabaseStore() is false there. The store
  // used to ask isDeployedProduction() instead, and every keyless read failed.
  it("reads memory on a keyless production server, as selectStore does", async () => {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("NODE_ENV", "production");
    db.configured = false;
    db.requiresStore = false;
    await memoryWhatsOnListingStore.replaceKind("event", [eventRow("keyless")], GENERATED);
    const store = whatsOnListingStore();
    expect(store).toBe(memoryWhatsOnListingStore);
    const snap = await store.readAll();
    expect(snap.failed).toBeUndefined();
    expect(snap.rows.map((row) => row.id)).toEqual(["keyless"]);
  });

  it("reads Supabase when it is configured", () => {
    db.configured = true;
    db.requiresStore = true;
    expect(whatsOnListingStore()).toBe(supabaseWhatsOnListingStore);
  });
});

describe("memoryWhatsOnListingStore", () => {
  it("keeps the durable generation stamp when a successful refresh wrote zero rows", async () => {
    db.generations = [{ kind: "event", generated_at: GENERATED }];
    expect(await supabaseWhatsOnListingStore.readAll()).toEqual({
      rows: [],
      generatedAt: GENERATED,
    });
  });
});

describe("supabaseWhatsOnListingStore", () => {
  it("writes and reads against the durable backend", async () => {
    const outcome = await supabaseWhatsOnListingStore.replaceKind("event", [eventRow("tm-1")], GENERATED);
    expect(outcome).toEqual({ written: 1 });
    const snap = await supabaseWhatsOnListingStore.readAll();
    expect(snap.rows).toHaveLength(1);
    expect(defined(snap.rows[0]).id).toBe("tm-1");
  });

  it("stores both dates of a weekly night under one listing", async () => {
    const dates = ["2026-08-29T20:00:00.000Z", "2026-09-05T20:00:00.000Z"];
    await supabaseWhatsOnListingStore.replaceKind("music", dates.map((startsAt) =>
      eventRow("music-saturday", { kind: "music", startsAt, endsAt: undefined })), GENERATED);
    expect(new Set(db.rows.map((row) => row.id)).size).toBe(2);
    const snap = await supabaseWhatsOnListingStore.readAll({ listingId: "music-saturday" });
    expect(snap.rows.map((row) => [row.id, row.startsAt])).toEqual(dates.map((at) => ["music-saturday", at]));
  });

  it("uses the oldest durable kind generation for combined freshness", async () => {
    await supabaseWhatsOnListingStore.replaceKind("event", [eventRow("event")], "2026-08-24T05:00:00.000Z");
    await supabaseWhatsOnListingStore.replaceKind(
      "quiz",
      [eventRow("quiz", { kind: "quiz", sourceId: "quiz" })],
      "2026-08-24T06:00:00.000Z",
    );
    expect((await supabaseWhatsOnListingStore.readAll()).generatedAt).toBe("2026-08-24T05:00:00.000Z");
  });

  it("reads every durable row past the PostgREST max-rows cap", async () => {
    const rows = Array.from({ length: 2_500 }, (_, i) =>
      eventRow(`tm-${String(i).padStart(4, "0")}`),
    );
    await supabaseWhatsOnListingStore.replaceKind("event", rows, GENERATED);
    await supabaseWhatsOnListingStore.replaceKind(
      "quiz",
      [eventRow("quiz-1", { kind: "quiz", sourceId: "quiz-1" })],
      GENERATED,
    );

    const snap = await supabaseWhatsOnListingStore.readAll();
    expect(snap.failed).toBeUndefined();
    expect(snap.rows).toHaveLength(2_501);
    expect(snap.rows.some((row) => row.id === "quiz-1")).toBe(true);
  });

  it("leaves rows outside a bounded read in the table, and keeps a row with no start", async () => {
    const sport = (id: string, startsAt: string) =>
      eventRow(id, { kind: "sport", startsAt, endsAt: undefined, sourceId: id });
    const outside = Array.from({ length: 60 }, (_, i) =>
      sport(`later-${i}`, `2026-10-${String(10 + (i % 5)).padStart(2, "0")}T20:00:00+01:00`),
    );
    await supabaseWhatsOnListingStore.replaceKind(
      "sport",
      [
        ...outside,
        sport("edge-in", "2026-10-06T20:00:00+01:00"),
        sport("edge-out", "2026-10-06T19:30:00+01:00"),
        sport("tonight", "2026-10-06T21:00:00+01:00"),
      ],
      GENERATED,
    );
    const quiz = (id: string, startsAt: string | undefined, over: Partial<WhatsOnRow> = {}) =>
      eventRow(id, { kind: "quiz", startsAt, endsAt: undefined, sourceId: id, ...over });
    await supabaseWhatsOnListingStore.replaceKind(
      "quiz",
      [
        ...Array.from({ length: 60 }, (_, i) => quiz(`quiz-later-${i}`, "2026-10-13T20:00:00+01:00")),
        quiz("quiz-edge-in", "2026-10-07T03:59:00+01:00"),
        quiz("quiz-edge-out", "2026-10-07T04:00:00+01:00"),
        quiz("quiz-no-start", undefined, { listedWindow: "tonight" }),
        quiz("quiz-running", "2026-08-24T19:00:00.000Z"),
      ],
      GENERATED,
    );
    db.rowsServed = 0;

    const snap = await supabaseWhatsOnListingStore.readAll({
      sportStartsFrom: Date.parse("2026-10-06T19:00:00.000Z"),
      sportStartsBefore: Date.parse("2026-10-07T03:00:00.000Z"),
      nonSportStartsBefore: Date.parse("2026-10-07T03:00:00.000Z"),
    });

    expect(snap.rows.map((row) => row.id).sort()).toEqual([
      "edge-in",
      "quiz-edge-in",
      "quiz-no-start",
      "quiz-running",
      "tonight",
    ]);
    expect(db.boundFilters.length).toBe(3);
    expect(db.rowsServed).toBeLessThan(10);
  });

  it("reads one kind without pulling sport rows", async () => {
    await supabaseWhatsOnListingStore.replaceKind(
      "sport",
      [eventRow("sport-1", { kind: "sport", sourceId: "sport-1", endsAt: undefined })],
      GENERATED,
    );
    await supabaseWhatsOnListingStore.replaceKind("event", [eventRow("tm-1")], GENERATED);
    db.rowsServed = 0;

    const snap = await supabaseWhatsOnListingStore.readAll({ kind: "event" });
    expect(snap.rows.map((row) => row.id)).toEqual(["tm-1"]);
    expect(db.rowsServed).toBe(1);
  });

  it("reads only the named lanes, narrowing a lane to its sources in the table", async () => {
    const labelled = (id: string, kind: WhatsOnRow["kind"], label: string) =>
      eventRow(id, { kind, sourceId: id, source: { label, url: `https://example.com/${id}` } });
    for (const kind of ["event", "music", "sport", "quiz"] as const) {
      await supabaseWhatsOnListingStore.replaceKind(
        kind,
        ["Ticketmaster", "Luma", "Pub residency"].map((label) => labelled(`${kind}-${label}`, kind, label)),
        GENERATED,
      );
    }
    db.rowsServed = 0;

    const snap = await supabaseWhatsOnListingStore.readAll({
      lanes: [
        { kind: "event" },
        { kind: "music", sources: ["Ticketmaster", "Luma"] },
        { kind: "sport", sources: ["Ticketmaster", "Luma"] },
      ],
    });

    const expected = [
      "event-Luma",
      "event-Pub residency",
      "event-Ticketmaster",
      "music-Luma",
      "music-Ticketmaster",
      "sport-Luma",
      "sport-Ticketmaster",
    ];
    expect(snap.rows.map((row) => row.id).sort()).toEqual(expected);
    expect(db.rowsServed).toBe(expected.length);
  });

  it("reads the generation stamp without reading listing rows", async () => {
    await supabaseWhatsOnListingStore.replaceKind("event", [eventRow("tm-1")], GENERATED);
    db.rowsServed = 0;
    await expect(supabaseWhatsOnListingStore.readGeneratedAt()).resolves.toEqual({
      generatedAt: GENERATED,
    });
    expect(db.rowsServed).toBe(0);
  });

  it("stores each listing under the city whose box holds it, and reads one city at a time", async () => {
    await supabaseWhatsOnListingStore.replaceKind(
      "event",
      [
        eventRow("camden", { lat: 51.5392, lng: -0.1426 }),
        eventRow("albert-hall", { placeName: "Albert Hall", lat: 53.4766, lng: -2.2475 }),
        eventRow("no-point"),
      ],
      GENERATED,
    );

    expect(db.rows.map((row) => [row.id, row.city])).toEqual([
      ["camden", "london"],
      ["albert-hall", "manchester"],
      ["no-point", "london"],
    ]);
    const ids = async (city?: string) =>
      (await supabaseWhatsOnListingStore.readAll(city ? { city } : {})).rows.map((row) => row.id).sort();
    expect(await ids()).toEqual(["camden", "no-point"]);
    expect(await ids("manchester")).toEqual(["albert-hall"]);
    expect(await ids("all")).toEqual(["albert-hall", "camden", "no-point"]);
  });

  it("flags a hard write failure", async () => {
    await supabaseWhatsOnListingStore.replaceKind("event", [eventRow("kept")], GENERATED);
    db.failWrite = true;
    const outcome = await supabaseWhatsOnListingStore.replaceKind("event", [eventRow("tm-1")], GENERATED);
    expect(outcome.failed).toBe(true);
    expect(outcome.written).toBe(0);
    expect((await supabaseWhatsOnListingStore.readAll()).rows.map((row) => row.id)).toEqual(["kept"]);
  });

  it("marks a failed read as failed, never as an empty listing", async () => {
    await supabaseWhatsOnListingStore.replaceKind("event", [eventRow("kept")], GENERATED);
    db.failRead = true;
    await expect(supabaseWhatsOnListingStore.readAll()).resolves.toEqual({
      rows: [],
      generatedAt: null,
      failed: true,
      failure: "read boom",
    });
  });

  it("keeps the other kinds when one kind cannot be read, and still says it failed", async () => {
    await supabaseWhatsOnListingStore.replaceKind("event", [eventRow("kept")], GENERATED);
    db.failKind = "sport";
    const snap = await supabaseWhatsOnListingStore.readAll();
    expect(snap).toMatchObject({ failed: true, failure: "read boom" });
    expect(snap.rows.map((row) => row.id)).toEqual(["kept"]);
  });
});
