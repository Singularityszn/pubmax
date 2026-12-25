import { afterEach, beforeEach, describe, it, expect } from "vitest";

import { handleWhatsOnRequest } from "@/lib/whatsOnHandler";
import { buildOutVenueMatchIndex } from "@/lib/out/venueMatch";
import {
  loadWhatsOn,
  mergeWhatsOn,
} from "@/lib/whatsOnStore";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { defined } from "@/__tests__/helpers/defined";

// The route now rate-limits per IP (S2) before anything else. Vercel's vitest
// run sets NODE_ENV=production with real Supabase env vars, which would send
// the limiter down its durable (network) path here; deleting the two env vars
// for the test keeps it on the deterministic in-memory path (same technique
// as __tests__/lastTrainRoute.test.ts).
const ORIGINAL_SUPABASE_URL = process.env.SUPABASE_URL;
const ORIGINAL_SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

afterEach(() => {
  if (ORIGINAL_SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = ORIGINAL_SUPABASE_URL;
  if (ORIGINAL_SUPABASE_SERVICE_ROLE_KEY === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = ORIGINAL_SUPABASE_SERVICE_ROLE_KEY;
});

const NOW = Date.parse("2026-07-11T20:00:00.000Z");

// Default startsAt is 22:00 London (21:00Z), just AFTER NOW (20:00Z), so a row
// with no explicit override is "currently live" and survives the default-path
// freshness guard (filterNotPast). The routing / merge / rate-limit tests below
// care about a servable row, not about staleness; the guard itself is covered
// by its own cases and by lib/whatsOn's hermetic suite.
function makeRow(overrides: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id: "r1",
    placeName: "The Test Arms",
    kind: "quiz",
    startsAt: "2026-07-11T22:00:00+01:00",
    title: "Pub quiz",
    source: { label: "Question One", url: "https://questionone.com/x/" },
    observedAt: "2026-07-11T18:00:00.000Z",
    confidence: "listed",
    area: "soho",
    ...overrides,
  };
}

function req(qs = ""): Request {
  return new Request(`http://localhost/api/whats-on${qs}`);
}

describe("mergeWhatsOn precedence", () => {
  it("a derived row never beats a listed/confirmed row at the same (place, kind, startsAt) key", () => {
    // Same regardless of which side (baseline/live) each confidence lands on,
    // and regardless of which one is "fresher" by observedAt — derived:0 must
    // lose the collision outright (CONFIDENCE_RANK), not just on a tie-break.
    const derivedNewer = makeRow({
      id: "derived",
      confidence: "derived",
      title: "derived",
      observedAt: "2026-07-11T19:59:00.000Z",
    });
    const listedOlder = makeRow({
      id: "listed",
      confidence: "listed",
      title: "listed",
      observedAt: "2026-07-11T10:00:00.000Z",
    });
    expect(defined(mergeWhatsOn([listedOlder], [derivedNewer])[0]).title).toBe("listed");
    expect(defined(mergeWhatsOn([derivedNewer], [listedOlder])[0]).title).toBe("listed");

    const confirmedOlder = makeRow({
      id: "confirmed",
      confidence: "confirmed",
      title: "confirmed",
      observedAt: "2026-07-11T10:00:00.000Z",
    });
    expect(defined(mergeWhatsOn([confirmedOlder], [derivedNewer])[0]).title).toBe("confirmed");
  });
});

describe("loadWhatsOn orchestration", () => {
  it("serves approved fixtures while excluding TheSportsDB fixtures", async () => {
    const fixture = (id: string) => makeRow({ id, placeName: id, kind: "sport", confidence: "derived", title: id });
    const result = await loadWhatsOn(
      { window: "tonight" },
      {
        now: NOW,
        loadBaseline: () => [fixture("sport-fixture-of-one"), fixture("sport-fixture-tsdb-one")],
        fetchLive: async () => [fixture("sport-fixture-fd-one"), fixture("sport-fixture-tsdb-two")],
      },
    );
    expect(result.rows.map((row) => row.id).sort()).toEqual([
      "sport-fixture-fd-one", "sport-fixture-of-one",
    ]);
  });

  it("drops an ambiguous pub name instead of assigning a guessed venue id", async () => {
    const response = await handleWhatsOnRequest(req("?window=tonight&pubOnly=1"), {
      now: NOW,
      loadBaseline: () => [makeRow({ placeName: "The Pub", lat: 51.5, lng: -0.1 })],
      fetchLive: async () => [],
      loadVenueMatchIndex: async () =>
        buildOutVenueMatchIndex([
          { id: "pub-1", name: "The Pub", borough: "Camden", lat: 51.5, lng: -0.1 },
          { id: "pub-2", name: "The Pub", borough: "Islington", lat: 51.5, lng: -0.1 },
        ]),
    });

    const body = await response.json();
    expect(body.rows).toEqual([]);
  });

  it("drops a stale venue id that is absent from the resolver index", async () => {
    const response = await handleWhatsOnRequest(req("?window=tonight&pubOnly=1"), {
      now: NOW,
      loadBaseline: () => [
        makeRow({ id: "stale-pub", placeName: "The Pub", venueId: "pub-removed" }),
      ],
      fetchLive: async () => [],
      loadVenueMatchIndex: async () =>
        buildOutVenueMatchIndex([
          { id: "pub-1", name: "The Pub", borough: "Camden", lat: 51.5, lng: -0.1 },
        ]),
    });

    const body = await response.json();
    expect(body.rows).toEqual([]);
  });

  it("keeps London default results inside Greater London before counting families", async () => {
    const london = makeRow({
      id: "london",
      placeName: "The London Arms",
      lat: 51.513,
      lng: -0.118,
    });
    const liverpool = makeRow({
      id: "liverpool",
      placeName: "The Liverpool Arms",
      lat: 53.4303544,
      lng: -2.9574746,
    });

    const result = await loadWhatsOn(
      { window: "tonight", limit: 10 },
      {
        now: NOW,
        loadBaseline: () => [liverpool, london],
        fetchLive: async () => [],
      },
    );

    expect(result.localityBasis).toBe("london-default");
    expect(result.rows.map((row) => row.id)).toEqual(["london"]);
  });

  it("drops past-dated rows on the DEFAULT (no window) query path (grace-aware, #408/#409/#417 semantics)", async () => {
    // NOW = 2026-07-11T20:00:00.000Z. The guard reads each row as an interval
    // [startsAt, effectiveEnd] (a point row's end is startsAt + its kind grace,
    // #417) and drops it once that interval has ended, so a point row whose whole
    // grace has elapsed never renders, while an all-day deal still running at NOW
    // correctly survives.
    const baseline = [
      // point row (quiz, no endsAt) whose start + 3h grace has fully elapsed by NOW
      // (14:00+01 = 13:00Z, +3h = 16:00Z < 20:00Z) -> past -> dropped
      makeRow({ id: "point-past", placeName: "Past Arms", startsAt: "2026-07-11T14:00:00+01:00" }),
      // interval row still running at NOW (endsAt in the future) -> kept, even though it started before NOW
      makeRow({
        id: "interval-live",
        placeName: "Live Arms",
        kind: "deal",
        startsAt: "2026-07-11T12:30:00+01:00",
        endsAt: "2026-07-11T23:00:00+01:00",
      }),
      // interval row whose endsAt has already passed -> past -> dropped
      makeRow({
        id: "interval-over",
        placeName: "Over Arms",
        kind: "deal",
        startsAt: "2026-07-11T10:00:00+01:00",
        endsAt: "2026-07-11T15:00:00+01:00",
      }),
      // future point row -> kept
      makeRow({ id: "future", placeName: "Future Arms", startsAt: "2026-07-12T19:30:00+01:00" }),
    ];
    const { rows } = await loadWhatsOn(
      {},
      { now: NOW, loadBaseline: () => baseline, fetchLive: async () => [] },
    );
    expect(rows.map((r) => r.id).sort()).toEqual(["future", "interval-live"]);
  });
});

// A "Checked" stamp is a claim that somebody looked, so it may only ever be
// built from a date somebody wrote into an artifact. It used to report the
// OLDEST contributing dataset, so one feed nobody had rebuilt since July dated
// the whole page while the deals feed beside it was rebuilt that morning.
// Captain decision 2026-08-10: report the freshest confirmation available at
// request time - with the clause that a stamp about ONE source still comes from
// that source, so a July lane still says July.
describe("the freshest confirmation available at request time", () => {
  it("refuses a live row's observedAt as evidence", async () => {
    // mapThingsToDoToRows falls back to the request instant when the provider
    // omits its own timestamp, so a live row can date itself "now" with nobody
    // having checked anything. Only the provider's own sourceObservedAt speaks
    // for the live layer.
    const result = await loadWhatsOn(
      {},
      {
        now: NOW,
        loadBaseline: () => [],
        fetchLive: async () => ({
          rows: [makeRow({ id: "live", observedAt: new Date(NOW).toISOString() })],
          sourceObservedAt: null,
        }),
      },
    );
    expect(result.rows.map((row) => row.id)).toEqual(["live"]);
    expect(result.sourceObservedAt).toBeNull();
    expect(result.sourceFreshnessKind).toBe("unknown");
    expect(result.kindObservedAt).toEqual({});
  });
});

describe("GET /api/whats-on serves the current service day and no other", () => {
  // A bare GET used to answer with every future row the bundled files held. On
  // Sunday 30 August 2026 that was 384 Wetherspoon weekday food clubs and
  // 244 KB, served as what is on tonight, on a night this same read had nothing
  // for. The scope is no longer a parameter a caller has to think to send.
  const TUESDAY_ROW = makeRow({
    id: "jdw-burgers-tuesday",
    kind: "deal",
    title: "Gourmet Burgers Club - every Tuesday",
    // Well past NOW's service day (Saturday 11 July 2026, London).
    startsAt: "2026-07-14T11:30:00+01:00",
    endsAt: "2026-07-14T23:00:00+01:00",
  });

  it("drops a row belonging to another day from a bare request", async () => {
    const res = await handleWhatsOnRequest(req(), {
      now: NOW,
      loadBaseline: () => [TUESDAY_ROW],
      fetchLive: async () => [],
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.rows).toEqual([]);
    // An empty night is an honest empty, never an error.
    expect(body.error).toBeUndefined();
  });

  it("keeps a row that is on tonight", async () => {
    const res = await handleWhatsOnRequest(req(), {
      now: NOW,
      loadBaseline: () => [makeRow(), TUESDAY_ROW],
      fetchLive: async () => [],
    });
    const body = await res.json();
    expect(body.rows.map((row: WhatsOnRow) => row.id)).toEqual(["r1"]);
  });
});

describe("GET /api/whats-on (handleWhatsOnRequest)", () => {
  it("applies params; unknown kind and bad near are dropped, not 400", async () => {
    const baseline = [
      makeRow({ id: "quiz1", kind: "quiz" }),
      makeRow({ id: "music1", kind: "music", lat: 51.51, lng: -0.1 }),
    ];
    const unknown = await handleWhatsOnRequest(req("?kind=bogus&near=not,coords"), {
      now: NOW,
      loadBaseline: () => baseline,
      fetchLive: async () => [],
    });
    expect(unknown.status).toBe(200);
    expect((await unknown.json()).rows).toHaveLength(2);

    const kinded = await handleWhatsOnRequest(req("?kind=music&near=51.5,-0.1&limit=1"), {
      now: NOW,
      loadBaseline: () => baseline,
      fetchLive: async () => [],
    });
    const body = await kinded.json();
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0].id).toBe("music1");
  });

  it("429s past its own ~60/min-per-IP budget, separate from the CityMCP surface", async () => {
    const deps = { now: NOW, loadBaseline: () => [makeRow()], fetchLive: async () => [] };
    const responses: Response[] = [];
    for (let i = 0; i < 61; i++) {
      responses.push(
        await handleWhatsOnRequest(
          new Request("http://localhost/api/whats-on", {
            headers: { "x-forwarded-for": "198.51.100.40" },
          }),
          deps,
        ),
      );
    }

    expect(responses.slice(0, 60).every((res) => res.status !== 429)).toBe(true);
    expect(defined(responses[60]).status).toBe(429);
    expect(await defined(responses[60]).json()).toEqual({
      rows: [],
      error: "Too many requests, slow down.",
      code: "RATE_LIMITED",
      retryable: true,
    });
  });
});
