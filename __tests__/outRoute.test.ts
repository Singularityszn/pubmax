import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  listOpen: vi.fn(),
}));

const limiter = vi.hoisted(() => ({ limited: false }));

const venueIndex = vi.hoisted(() => ({
  readable: true,
  venues: new Map<string, string>([
    ["venue-angel-islington", "The Angel"],
    ["venue-mcr-northern", "The Northern"],
  ]),
}));

vi.mock("@/lib/socialCrewStore", () => ({
  createSocialCrewStore: () => store,
}));

vi.mock("@/lib/outRateLimit", () => ({
  isOutLimited: vi.fn(async () => limiter.limited),
}));

vi.mock("@/lib/venueIndex", () => ({
  getVenueIndexSnapshot: vi.fn(async () => ({
    index: new Map(),
    loadedCities: new Set(["london"]),
    complete: true,
  })),
  lookupCanonicalVenue: vi.fn(async (id: string) => {
    if (!venueIndex.readable) return { status: "unavailable", canonicalId: id };
    const name = venueIndex.venues.get(id);
    return name
      ? {
          status: "found",
          canonicalId: id,
          venue: { id, name, borough: "Islington", lat: 51.53, lng: -0.1 },
          slimVenue: { id, name },
        }
      : { status: "unknown", canonicalId: id };
  }),
}));

vi.mock("@/lib/planStore", () => ({
  planStateResult: vi.fn(async () => ({ ok: true, plan: null })),
}));

import { GET } from "@/app/api/out/route";
import { createTicketmasterProvider } from "@/lib/events/ticketmaster";
import { OUT_OPEN_PLAN_LIMIT, outPlansWindow, type OutOpenPlan } from "@/lib/out";
import {
  MAX_OUT_EVENTS,
  buildOutResponse,
  outDayWindow,
  parseOutQuery,
} from "@/lib/out/loadOut";
import { outDates } from "@/lib/out/days";
import {
  OUT_READY_CACHE_CONTROL,
  OUT_UNSETTLED_CACHE_CONTROL,
  outAnswerView,
} from "@/lib/out/outStatus";
import { buildOutVenueMatchIndex } from "@/lib/out/venueMatch";
import { londonServiceDayBounds } from "@/lib/whatsOn";
import { filterTonightPubSurfaceRows } from "@/lib/tonightOutListings";
import type { OutDate, OutResponse } from "@/lib/out/types";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { __resetWhatsOnListingStore, memoryWhatsOnListingStore } from "@/lib/whatsOnListingStore";
import { defined } from "@/__tests__/helpers/defined";

const FIXTURE_NOW = new Date("2026-08-16T17:00:00.000Z");
const LISTED_PUB_INDEX = buildOutVenueMatchIndex([
  { id: "venue-1137z1c", name: "The Lexington", borough: "Islington", lat: 51.5326, lng: -0.1119 },
]);
const ORIGINAL_SUPABASE_URL = process.env.SUPABASE_URL;
const ORIGINAL_SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ORIGINAL_TM = process.env.TICKETMASTER_API_KEY;

function eventRow(overrides: Partial<WhatsOnRow> = {}): WhatsOnRow {
  return {
    id: "events-tm-1",
    placeName: "Soho Theatre",
    lat: 51.5146,
    lng: -0.1314,
    kind: "event",
    startsAt: "2026-08-16T19:00:00.000Z",
    title: "A Night at the Playhouse",
    source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/1" },
    observedAt: "2026-08-16T09:00:00.000Z",
    confidence: "listed",
    sourceId: "1",
    ...overrides,
  };
}

function openPlan(overrides: Partial<OutOpenPlan> = {}): OutOpenPlan {
  return {
    crewId: "50000000-0000-4000-8000-000000000001",
    title: "Friday at the Angel",
    startTime: "2026-08-21T18:30:00.000Z",
    stopVenueId: "venue-angel-islington",
    stopVenueName: "The Angel",
    hostHandle: "alice",
    memberCount: 1,
    meetingPoint: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  limiter.limited = false;
  venueIndex.readable = true;
  store.listOpen.mockResolvedValue([]);
  vi.useFakeTimers();
  vi.setSystemTime(FIXTURE_NOW);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.TICKETMASTER_API_KEY;
  delete process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (ORIGINAL_SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = ORIGINAL_SUPABASE_URL;
  if (ORIGINAL_SUPABASE_SERVICE_ROLE_KEY === undefined) {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  } else {
    process.env.SUPABASE_SERVICE_ROLE_KEY = ORIGINAL_SUPABASE_SERVICE_ROLE_KEY;
  }
  if (ORIGINAL_TM === undefined) delete process.env.TICKETMASTER_API_KEY;
  else process.env.TICKETMASTER_API_KEY = ORIGINAL_TM;
});

describe("buildOutResponse", () => {
  it("is degraded when a configured provider fails, and still returns bundled rows", async () => {
    const body = await buildOutResponse(
      { city: "london", day: "today" },
      {
        now: FIXTURE_NOW.getTime(),
        loadBaseline: () => [eventRow()],
        liveProviders: [
          {
            name: "ticketmaster",
            isConfigured: () => true,
            fetchTonight: async () => {
              throw new Error("Ticketmaster Discovery API returned 503");
            },
          },
        ],
      },
    );
    expect(body.status).toBe("degraded");
    expect(body.events).toHaveLength(1);
    expect(defined(body.events[0]).title).toBe("A Night at the Playhouse");
    // The public body says the lane is degraded and nothing about the upstream.
    expect(body.providers[0]).toEqual({
      name: "ticketmaster",
      configured: true,
      rows: 0,
      status: "degraded",
    });
    expect(JSON.stringify(body)).not.toContain("503");
  });

  it("answers with the stored listings within 3 s when Ticketmaster hangs", async () => {
    process.env.TICKETMASTER_API_KEY = "test-key";
    createTicketmasterProvider().reset();
    // Fake timers do not move the native clock behind AbortSignal.timeout.
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
      return controller.signal;
    });
    vi.mocked(fetch).mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError")));
    }));
    const answered = vi.fn<(body: OutResponse) => void>();
    const answer = buildOutResponse(
      { city: "london", day: "today" },
      {
        now: FIXTURE_NOW.getTime(),
        loadBaseline: () => [eventRow()],
        loadVenueMatchIndex: async () => LISTED_PUB_INDEX,
      },
    ).then(answered);
    await vi.advanceTimersByTimeAsync(3_000);
    timeout.mockRestore();
    expect(answered).toHaveBeenCalledOnce();
    await answer;
    const body = defined(answered.mock.calls[0])[0];
    expect(body.events.map((event) => event.id)).toEqual(["events-tm-1"]);
    expect(body.providers).toEqual([
      { name: "ticketmaster", configured: true, rows: 0, status: "degraded" },
    ]);
  });

  describe("with a deadline on the live lane", () => {
    const LIVE_MS = 1_000;
    const DEADLINE_MS = 150;
    const atPub = { placeName: "The Lexington", lat: 51.5326, lng: -0.1119, venueId: "venue-1137z1c" };
    const liveOnly = eventRow({ id: "events-tm-late", sourceId: "late", ...atPub });

    async function answerAt(ms: number, stored: WhatsOnRow[], live: () => WhatsOnRow[]) {
      const answered = vi.fn<(body: OutResponse) => void>();
      void buildOutResponse(
        { city: "london", day: "today", audience: "vibes" },
        {
          now: FIXTURE_NOW.getTime(),
          liveDeadline: {
            ms: DEADLINE_MS,
            standsAlone: (events) => filterTonightPubSurfaceRows(events, FIXTURE_NOW.getTime()).length > 0,
          },
          loadBaseline: () => stored,
          loadVenueMatchIndex: async () => LISTED_PUB_INDEX,
          liveProviders: [{
            name: "ticketmaster",
            isConfigured: () => true,
            fetchTonight: () => new Promise((resolve, reject) => {
              setTimeout(() => {
                try { resolve(live()); } catch (error) { reject(error); }
              }, LIVE_MS);
            }),
          }],
        },
      ).then(answered);
      await vi.advanceTimersByTimeAsync(ms);
      return answered.mock.calls[0]?.[0];
    }

    it("answers with tonight's stored listings and never reads the lapse as a failure", async () => {
      const lines = vi.spyOn(console, "log").mockImplementation(() => {});
      const body = defined(await answerAt(DEADLINE_MS, [eventRow(atPub)], () => [liveOnly]));
      const logged = lines.mock.calls.flat().join("\n");
      lines.mockRestore();
      expect(body.events.map((row) => row.id)).toEqual(["events-tm-1"]);
      expect(body).toMatchObject({ status: "ready", listingsStatus: "ready", providers: [] });
      expect(body.reason).toBeUndefined();
      expect(logged).not.toContain("out.provider_failed");
      expect(logged).toContain("ticketmaster:not-waited:0");
    });

    it.each([
      ["nothing", []],
      ["only another night's listings", [eventRow({ ...atPub, startsAt: "2026-08-19T19:00:00.000Z" })]],
      ["only listings too old for the page to show", [eventRow({ ...atPub, observedAt: "2026-08-14T09:00:00.000Z" })]],
      ["only events with no pub and no pint before", [eventRow()]],
    ])("still waits for the live lane when the store holds %s", async (_label, stored) => {
      expect(await answerAt(LIVE_MS - 1, stored, () => [liveOnly])).toBeUndefined();
      const body = defined(await answerAt(LIVE_MS, stored, () => [liveOnly]));
      expect(body.events.map((row) => row.id)).toContain("events-tm-late");
    });
  });

  it("serves a map city its own listings and never another city's rows", async () => {
    const bristolRow = eventRow({
      id: "events-tm-bristol",
      sourceId: "bristol-1",
      placeName: "O2 Academy Bristol",
      lat: 51.4513,
      lng: -2.5972,
    });
    const body = await buildOutResponse(
      { city: "bristol", day: "today" },
      {
        now: FIXTURE_NOW.getTime(),
        loadBaseline: () => [eventRow(), bristolRow],
        liveProviders: [],
      },
    );
    expect(body.events.map((event) => event.id)).toEqual(["events-tm-bristol"]);
  });

  it("closes the weekend at Sunday's own service end, not at Monday daytime", () => {
    // Friday 20:00 London.
    const friday = Date.parse("2026-08-14T19:00:00.000Z");
    const weekend = outDayWindow("weekend", friday);
    const sundayEvening = Date.parse("2026-08-16T20:00:00.000Z");
    const mondayMatinee = Date.parse("2026-08-17T13:00:00.000Z"); // Mon 14:00 BST
    expect(sundayEvening).toBeLessThan(weekend.endMs);
    // Sunday's evening closes at Monday 04:00; a Monday matinee is not a
    // weekend night and must fall outside the chip's window.
    expect(mondayMatinee).toBeGreaterThanOrEqual(weekend.endMs);
    expect(weekend.endMs).toBe(Date.parse(londonServiceDayBounds(sundayEvening).end));
  });

  it("keeps Sunday night inside the weekend window in the small hours", () => {
    // Sunday 02:00 London still belongs to SATURDAY's service evening. Reading
    // the weekday off `now` instead put Friday a day early and cut Sunday out.
    const sundaySmallHours = Date.parse("2026-08-16T01:00:00.000Z"); // Sun 02:00 BST
    const weekend = outDayWindow("weekend", sundaySmallHours);
    const sundayEvening = Date.parse("2026-08-16T20:00:00.000Z");
    expect(sundayEvening).toBeGreaterThanOrEqual(weekend.startMs);
    expect(sundayEvening).toBeLessThan(weekend.endMs);
  });

  it.each([
    ["before midnight", "2027-01-02T12:00:00Z", "2027-01-02", "2027-01-09"],
    ["after midnight, before 04:00", "2027-01-03T03:59:00Z", "2027-01-02", "2027-01-09"],
    ["from 04:00", "2027-01-03T04:00:00Z", "2027-01-03", "2027-01-10"],
    ["across the year", "2026-12-28T12:00:00Z", "2026-12-28", "2027-01-04"],
  ])("offers tonight and the next seven nights %s", (_when, at, first, last) => {
    const now = Date.parse(at);
    const ask = (day: string) => parseOutQuery(new URLSearchParams({ day }), now)?.day ?? null;
    const dates = outDates(now);
    expect(dates).toHaveLength(8);
    expect([dates[0], dates[7]]).toEqual([first, last]);
    expect(dates.map(ask)).toEqual(dates);
    const outside = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
    expect([outside(first, -1), outside(last, 1), "2027-02-31", "tonight", ""].map(ask)).toEqual([null, null, null, null, null]);
  });

  it("keeps tonight's evening window and gives a chosen day the whole service day, today included, on both sides of a clock change", () => {
    const now = Date.parse("2027-03-26T12:00:00Z");
    const night = (date: OutDate) => Object.values(outDayWindow(date, now)).map((ms) => new Date(ms).toISOString());
    expect(new Date(outDayWindow("today", now).startMs).getUTCHours()).toBe(16);
    expect(night("2027-03-26")).toEqual(["2027-03-26T04:00:00.000Z", "2027-03-27T04:00:00.000Z"]);
    expect(night("2027-03-27")).toEqual(["2027-03-27T04:00:00.000Z", "2027-03-28T03:00:00.000Z"]);
    expect(night("2027-03-28")).toEqual(["2027-03-28T03:00:00.000Z", "2027-03-29T03:00:00.000Z"]);
  });

  it("answers a chosen night with that night's pub listings, a few pubs for each match", async () => {
    const now = Date.parse("2027-01-02T12:00:00Z");
    const pubs = Array.from({ length: 40 }, (_, index) => ({
      id: `venue-pub${index}`, name: `Pub ${index}`, borough: "Islington", lat: 51.53 + index / 1_000, lng: -0.11,
    }));
    const quiz = eventRow({
      id: "quiz-qo-1", kind: "quiz", placeName: "Pub 1, Angel", venueId: "venue-pub1", title: "Pub quiz",
      startsAt: "2027-01-05T19:30:00Z", observedAt: "2027-01-02T05:30:00Z",
      source: { label: "Question One", url: "https://questionone.com/venues/1" }, sourceId: undefined,
    });
    const fixtures = pubs.map((pub) => ({
      ...quiz, id: `sport-fixture-of-1-${pub.id}`, kind: "sport" as const, placeName: pub.name, venueId: pub.id,
      lat: pub.lat, lng: pub.lng, title: "Arsenal v Chelsea", startsAt: "2027-01-05T20:15:00Z",
    }));
    const live = vi.fn(async () => []);
    const nearest = parseOutQuery(new URLSearchParams({ day: "2027-01-05", audience: "vibes", near: "51.57,-0.11" }), now)!;
    const near = await buildOutResponse(nearest, {
      now, loadBaseline: () => fixtures, loadVenueMatchIndex: async () => buildOutVenueMatchIndex(pubs),
    });
    expect(near.events.map((row) => row.venueId).sort()).toEqual(pubs.slice(-12).map((pub) => pub.id));
    expect(parseOutQuery(new URLSearchParams({ day: "today", near: "51.57,-0.11" }), now)).toBeNull();
    const body = await buildOutResponse({ city: "london", day: "2027-01-05", audience: "vibes" }, {
      now,
      loadBaseline: () => [
        quiz, { ...quiz, id: "quiz-other-night", startsAt: "2027-01-06T19:30:00Z" },
        { ...quiz, id: "quiz-late-night-before", startsAt: "2027-01-05T03:30:00Z" }, ...fixtures,
      ],
      liveProviders: [{ name: "ticketmaster", isConfigured: () => true, fetchTonight: live }],
      loadVenueMatchIndex: async () => buildOutVenueMatchIndex(pubs),
    });
    expect(live).not.toHaveBeenCalled();
    expect(body.status).toBe("ready");
    expect(body.events.filter((row) => row.kind === "quiz").map((row) => [row.id, row.venueId])).toEqual([["quiz-qo-1", "venue-pub1"]]);
    expect(body.events.filter((row) => row.kind === "sport")).toHaveLength(3);

    const quiet = await buildOutResponse({ city: "bristol", day: "2027-01-05" }, {
      now, loadBaseline: () => [], loadVenueMatchIndex: async () => buildOutVenueMatchIndex(pubs),
    });
    expect(quiet).toMatchObject({ status: "ready", events: [] });
  });

  it("takes down a stored show that a live read says is cancelled, and names it", async () => {
    const calledOffAt = FIXTURE_NOW.getTime() - 60_000;
    // Put back on after the source called it off. The cached answer is the older word.
    const back = eventRow({ id: "back", sourceId: "tm-back", observedAt: FIXTURE_NOW.toISOString(), title: "Put back on" });
    const shows = [
      ...[eventRow({ id: "off", sourceId: "tm-off" }), eventRow({ id: "on", sourceId: "tm-on" })]
        .map((row) => ({ ...row, observedAt: new Date(calledOffAt - 60_000).toISOString() })), back,
    ];
    await memoryWhatsOnListingStore.replaceKind("event", shows, FIXTURE_NOW.toISOString());
    const body = await buildOutResponse({ city: "london", day: "today" }, {
      now: FIXTURE_NOW.getTime(),
      liveProviders: [{ name: "ticketmaster", isConfigured: () => true, fetchTonight: async () => ({ rows: [], withdrawnIds: ["tm-off", "tm-unknown", "tm-back"], at: calledOffAt }) }],
    });
    expect(body.events.map((row) => row.id).sort()).toEqual(["back", "on"]);
    expect(body.withdrawn).toEqual(["tm-off", "tm-unknown"]);
    // The store drops it too, so a chosen day, a search near a spot and its own page all agree.
    expect((await memoryWhatsOnListingStore.readAll({ city: "all" })).rows.map((row) => row.id).sort()).toEqual(["back", "on"]);
    __resetWhatsOnListingStore();
  });

  it("windows a date-only row against its own stated evening", async () => {
    const dateOnly: WhatsOnRow = {
      id: "events-cm-1",
      placeName: "Camberwell",
      lat: 51.474,
      lng: -0.093,
      kind: "event",
      startsDate: "2026-08-16",
      timeEvidence: "Date listed, start time not published",
      title: "Sunday roast club",
      source: { label: "common", url: "https://www.common-social.com/post/abc" },
      observedAt: "2026-08-16T09:00:00.000Z",
      confidence: "listed",
    };
    const today = await buildOutResponse(
      { city: "london", day: "today" },
      { now: FIXTURE_NOW.getTime(), loadBaseline: () => [dateOnly], liveProviders: [] },
    );
    expect(today.events.map((row) => row.id)).toEqual(["events-cm-1"]);
    expect(defined(today.events[0]).startsAt).toBeUndefined();

    const tomorrow = await buildOutResponse(
      { city: "london", day: "tomorrow" },
      { now: FIXTURE_NOW.getTime(), loadBaseline: () => [dateOnly], liveProviders: [] },
    );
    expect(tomorrow.events).toEqual([]);
  });

  it("never treats a failed baseline read as an empty market", async () => {
    const body = await buildOutResponse(
      { city: "london", day: "today" },
      {
        now: FIXTURE_NOW.getTime(),
        loadBaseline: () => {
          throw new Error("events file unreadable");
        },
        liveProviders: [],
      },
    );
    expect(body.status).toBe("degraded");
    expect(body.events).toEqual([]);
    expect(body.openPlans).toEqual([]);
  });

  it("reserves the Vibes cap for eligible evening and late events", async () => {
    const daytime = Array.from({ length: 110 }, (_, index) => eventRow({
      id: `day-${index}`, sourceId: `day-${index}`, title: `Day ${index}`,
      startsAt: "2026-08-16T15:30:00.000Z",
    }));
    const evening = eventRow({ id: "evening", sourceId: "evening", startsAt: "2026-08-16T19:00:00.000Z" });
    const late = eventRow({ id: "late", sourceId: "late", startsAt: "2026-08-17T01:00:00.000Z" });
    const family = eventRow({ id: "family", sourceId: "family", detail: "Children's Theatre" });
    const options = { now: FIXTURE_NOW.getTime(), loadBaseline: () => [...daytime, evening, late, family], liveProviders: [] };
    const vibes = await buildOutResponse({ city: "london", day: "today", audience: "vibes" }, options);
    expect(vibes.events.map((row) => row.id)).toEqual(["evening", "late"]);
    expect(vibes.more).toBeUndefined();
    const general = await buildOutResponse({ city: "london", day: "today" }, options);
    expect(general.events).toHaveLength(MAX_OUT_EVENTS);
    expect(general.more).toBe(true);
    expect(general.events.slice(0, 3).map((row) => row.id)).toEqual(["evening", "family", "late"]);

    const stillOn = await buildOutResponse({ city: "london", day: "today", audience: "vibes" }, {
      ...options, loadBaseline: () => [{ ...defined(daytime[0]), endsAt: "2026-08-16T22:00:00.000Z" }],
    });
    expect(stillOn.events.map((row) => row.id)).toEqual(["day-0"]);
  });
});

describe("a row with no stated time answers only the day it was listed for", () => {
  const listedTonight = () => [
    eventRow({ id: "listed-tonight", startsAt: undefined, listedWindow: "tonight" }),
  ];

  it("refuses it under Tomorrow and Weekend rather than claiming the wrong day", async () => {
    for (const day of ["tomorrow", "weekend"] as const) {
      const body = await buildOutResponse(
        { city: "london", day },
        { now: FIXTURE_NOW.getTime(), loadBaseline: listedTonight, liveProviders: [] },
      );
      expect(body.events).toEqual([]);
    }
  });
});

describe("the live lanes are asked at once", () => {
  it("starts every configured provider before the first one answers", async () => {
    // Each lane carries its own request timeout. Walked one after another, two
    // slow upstreams cost more than the route's whole budget and the reader
    // gets a platform error instead of the honest degraded body.
    const trace: string[] = [];
    const lane = (name: string) => ({
      name,
      isConfigured: () => true,
      fetchTonight: async () => {
        trace.push(`start:${name}`);
        await Promise.resolve();
        await Promise.resolve();
        trace.push(`end:${name}`);
        return [] as WhatsOnRow[];
      },
    });

    await buildOutResponse(
      { city: "london", day: "today" },
      {
        now: FIXTURE_NOW.getTime(),
        loadBaseline: () => [],
        liveProviders: [lane("ticketmaster"), lane("skiddle")],
      },
    );

    expect(trace.slice(0, 2)).toEqual(["start:ticketmaster", "start:skiddle"]);
  });
});

describe("the two lanes fold onto one listing", () => {
  it("shows a Ticketmaster event once, keeping the bundled row's venue match", async () => {
    const bundled = eventRow({
      id: "events-tm-bundled",
      venueId: "venue-1137z1c",
      placeName: "The Lexington",
      sourceId: "tm-1",
      observedAt: "2026-08-16T06:00:00.000Z",
    });
    // Same listing off the live seam: no venue index, so no venueId, and the
    // place name alone gives dedupeRows a different key.
    const live = eventRow({
      id: "events-tm-live",
      placeName: "The Lexington",
      sourceId: "tm-1",
      observedAt: "2026-08-16T16:00:00.000Z",
      venueId: "   ",
    });
    const body = await buildOutResponse(
      { city: "london", day: "today" },
      {
        now: FIXTURE_NOW.getTime(),
        loadBaseline: () => [bundled],
        liveProviders: [
          { name: "ticketmaster", isConfigured: () => true, fetchTonight: async () => [live] },
        ],
        loadVenueMatchIndex: async () => LISTED_PUB_INDEX,
      },
    );
    expect(body.events).toHaveLength(1);
    expect(defined(body.events[0]).observedAt).toBe("2026-08-16T16:00:00.000Z");
    expect(defined(body.events[0]).venueId).toBe("venue-1137z1c");
  });
});

describe("GET /api/out", () => {
  it("sets the edge cache header on a 200, matched to how settled the answer is", async () => {
    const res = await GET(new Request("http://localhost/api/out?city=london&day=today"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(["ready", "degraded", "not-configured"]).toContain(body.status);
    expect(res.headers.get("cache-control")).toBe(
      body.status === "ready" && body.venueMatch === "ready"
        ? OUT_READY_CACHE_CONTROL
        : OUT_UNSETTLED_CACHE_CONTROL,
    );
    expect(Array.isArray(body.events)).toBe(true);
    expect(body.openPlans).toEqual([]);
  });
});

describe("GET /api/out openPlans", () => {
  beforeEach(() => {
    process.env.TICKETMASTER_API_KEY = "test-key";
    store.listOpen.mockResolvedValue([openPlan()]);
  });

  it("answers ready plans with the meeting point a card renders", async () => {
    const response = await GET(new Request("http://localhost/api/out?city=london&day=today"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.openPlans).toHaveLength(1);
    expect(body.openPlans[0].meetingPoint).toEqual({
      kind: "venue",
      name: "The Angel",
      lat: 51.53,
      lng: -0.1,
    });
    expect(Array.isArray(body.events)).toBe(true);
    expect(store.listOpen).toHaveBeenCalledWith({
      from: expect.any(String),
      until: expect.any(String),
      city: "london",
      limit: OUT_OPEN_PLAN_LIMIT,
    });
  });

  it.each([
    ["stalls", () => new Promise(() => {})],
    ["fails before the listings settle", () => Promise.reject(new Error("rpc down"))],
  ])("answers with the events when the open-plan read %s", async (_case, read) => {
    store.listOpen.mockImplementation(read);
    // Ticketmaster answers only after the plans deadline, so a plans read that
    // waits for the listings never settles.
    createTicketmasterProvider().reset();
    const ticketmaster = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValue(ticketmaster.promise);
    const answer = GET(new Request("http://localhost/api/out?city=london&day=today"));
    await vi.advanceTimersByTimeAsync(3_000);
    ticketmaster.resolve(Response.json({}));
    const body = await (await answer).json();
    expect(Array.isArray(body.events)).toBe(true);
    expect(body.openPlans).toEqual([]);
    expect(body.openPlansStatus).toBe("degraded");
  });

  it("hides open crew discovery during emergency rollback", async () => {
    process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH = "0";

    const response = await GET(new Request("http://localhost/api/out?city=london&day=today"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.openPlans).toBeNull();
    expect(body.openPlansStatus).toBe("preview");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(store.listOpen).not.toHaveBeenCalled();
  });

  it("refuses an unauthenticated flood", async () => {
    limiter.limited = true;
    const response = await GET(new Request("http://localhost/api/out"));
    expect(response.status).toBe(429);
    expect(store.listOpen).not.toHaveBeenCalled();
  });
});

describe("GET /api/out city openPlans", () => {
  const manchesterPlan = openPlan({
    crewId: "50000000-0000-4000-8000-000000000002",
    title: "Northern Quarter round",
    stopVenueId: "venue-mcr-northern",
    stopVenueName: "The Northern",
  });

  beforeEach(() => {
    process.env.TICKETMASTER_API_KEY = "test-key";
    store.listOpen.mockImplementation(async (input: { city: string }) => {
      if (input.city === "manchester") return [manchesterPlan];
      return [openPlan()];
    });
  });

  it("asks the RPC for the requested city", async () => {
    const london = await (
      await GET(new Request("http://localhost/api/out?city=london&day=today"))
    ).json();
    expect(london.openPlans.map((plan: OutOpenPlan) => plan.crewId)).toEqual([
      openPlan().crewId,
    ]);
    expect(store.listOpen).toHaveBeenCalledWith(
      expect.objectContaining({ city: "london" }),
    );

    const manchester = await (
      await GET(new Request("http://localhost/api/out?city=manchester&day=today"))
    ).json();
    expect(manchester.openPlans.map((plan: OutOpenPlan) => plan.crewId)).toEqual([
      manchesterPlan.crewId,
    ]);
    expect(store.listOpen).toHaveBeenCalledWith(
      expect.objectContaining({ city: "manchester" }),
    );
  });

  it("drops a row whose Stop 1 cannot be resolved for the meeting point", async () => {
    store.listOpen.mockResolvedValue([
      openPlan({ stopVenueId: "venue-gone-from-the-index" }),
      openPlan({ crewId: "50000000-0000-4000-8000-000000000003", stopVenueId: null }),
    ]);
    const body = await (
      await GET(new Request("http://localhost/api/out?city=london&day=today"))
    ).json();
    expect(body.openPlans).toEqual([]);
  });
});

describe("outAnswerView", () => {
  const heldBody: Pick<OutResponse, "status" | "events" | "reason"> = {
    status: "ready",
    events: [],
  };
  const answer = { day: "today" as const, body: heldBody, failed: false };

  it("is pending again the moment another day is pressed, holding no stale cards", () => {
    const view = outAnswerView(answer, "weekend");
    expect(view.body).toBeNull();
    expect(view.pending).toBe(true);
  });

  it("carries a failed read for its own day, and never as another day's", () => {
    const held = { day: "tomorrow" as const, body: null, failed: true };
    expect(outAnswerView(held, "tomorrow")).toEqual({ body: null, failed: true, pending: false });
    expect(outAnswerView(held, "today")).toEqual({ body: null, failed: false, pending: true });
  });
});

describe("the live lane is venue-matched at request time", () => {
  // The loss point: /api/out served four Ticketmaster rows with no venueId
  // because matching lived only in the refresh CLI, so /out dropped every one
  // of them and printed a bare status line over an empty page.
  const slimIndex = buildOutVenueMatchIndex([
    { id: "venue-1137z1c", name: "The Lexington", borough: "Islington", lat: 51.5326, lng: -0.1119 },
    { id: "venue-1d1tez", name: "The Dublin Castle", borough: "Camden", lat: 51.5397, lng: -0.1429 },
  ]);
  const liveLexington = eventRow({
    id: "events-tm-lex",
    sourceId: "tm-lex",
    kind: "music",
    placeName: "The Lexington",
    title: "Live band night",
    lat: 51.5326,
    lng: -0.1119,
  });
  const ticketmaster = (rows: WhatsOnRow[]) => ({
    name: "ticketmaster",
    isConfigured: () => true,
    fetchTonight: async () => rows,
  });

  it("gives a live row with a listed venue name its venueId, so it reaches the pub list", async () => {
    const body = await buildOutResponse(
      { city: "london", day: "today" },
      {
        now: FIXTURE_NOW.getTime(),
        loadBaseline: () => [],
        liveProviders: [ticketmaster([liveLexington])],
        loadVenueMatchIndex: async () => slimIndex,
      },
    );
    expect(body.status).toBe("ready");
    expect(body.venueMatch).toBe("ready");
    expect(body.events).toHaveLength(1);
    expect(defined(body.events[0]).venueId).toBe("venue-1137z1c");
  });

  it("never serves a same-night row after its effective end", async () => {
    const finished = eventRow({
      id: "events-tm-finished",
      sourceId: "tm-finished",
      placeName: "The Lexington",
      title: "Finished gig",
      startsAt: "2026-08-16T18:00:00.000Z",
      lat: 51.5326,
      lng: -0.1119,
    });
    const now = Date.parse("2026-08-16T22:30:00.000Z");
    const body = await buildOutResponse(
      { city: "london", day: "today" },
      {
        now,
        loadBaseline: () => [],
        liveProviders: [ticketmaster([finished])],
        loadVenueMatchIndex: async () => slimIndex,
      },
    );
    expect(body.events).toEqual([]);
  });

  it("does not promote an unresolved bundled row through the weaker live matcher", async () => {
    const unresolvedBundled = eventRow({
      id: "events-bundled-lex",
      sourceId: "bundled-lex",
      placeName: "The Lexington",
      venueId: undefined,
      lat: 51.5326,
      lng: -0.1119,
    });
    const body = await buildOutResponse(
      { city: "london", day: "today" },
      {
        now: FIXTURE_NOW.getTime(),
        loadBaseline: () => [unresolvedBundled],
        liveProviders: [],
        loadVenueMatchIndex: async () => slimIndex,
      },
    );
    expect(defined(body.events[0]).venueId).toBeUndefined();
    expect(body.unmatchedCount).toBe(1);
  });
});

describe("the open plans window follows the London clock", () => {
  it("opens and closes at 05:00 London in summer time", () => {
    const julyMidday = Date.parse("2026-07-15T11:00:00.000Z");
    expect(outPlansWindow("today", julyMidday)).toEqual({
      from: "2026-07-15T04:00:00.000Z",
      until: "2026-07-16T04:00:00.000Z",
    });
    expect(outPlansWindow("tomorrow", julyMidday)).toEqual({
      from: "2026-07-16T04:00:00.000Z",
      until: "2026-07-17T04:00:00.000Z",
    });
  });

  it("runs the summer weekend from Friday 17:00 to Sunday 05:00 London", () => {
    expect(outPlansWindow("weekend", Date.parse("2026-07-15T11:00:00.000Z"))).toEqual({
      from: "2026-07-17T16:00:00.000Z",
      until: "2026-07-19T04:00:00.000Z",
    });
  });
});
