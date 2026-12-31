import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/last-train/route";
import { __resetStableValueCache } from "@/lib/stableValueCache.server";
import { defined } from "@/__tests__/helpers/defined";

// The route picks its stations from the bundled pack. Each test names its own.
const pack = vi.hoisted(() => ({ stations: [] as object[], beyondReach: {} as object }));
vi.mock("@/lib/tflStations.server", () => ({
  nearestTflStations: () => pack.stations,
  nearestTflStationAtAnyDistance: () => pack.beyondReach,
}));
function setStations(stations: object[]): void {
  pack.stations = stations;
}

const realFetch = global.fetch;
const ORIGINAL_SUPABASE_URL = process.env.SUPABASE_URL;
const ORIGINAL_SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

type MockStation = { id: string; commonName: string; lat: number; lon: number };

const OXFORD_CIRCUS_FIXTURE: MockStation = {
  id: "940GZZLUOXC",
  commonName: "Oxford Circus",
  lat: 51.5,
  lon: -0.12,
};

function mockLastTrainResponses(
  hour: string,
  minute: string,
  station: MockStation | MockStation[] = OXFORD_CIRCUS_FIXTURE,
): void {
  const stations = Array.isArray(station) ? station : [station];
  setStations(stations.map((stop) => ({
    ...stop,
    distance: 0,
    lines: [{ id: "victoria", name: "Victoria" }],
  })));
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/Line/victoria/Timetable/")) {
      return new Response(
        JSON.stringify({
          timetable: {
            routes: [
              {
                schedules: [{ name: "Saturday", lastJourney: { hour, minute } }],
              },
            ],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/Arrivals")) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/Line/victoria/Status")) {
      return new Response(
        JSON.stringify([
          {
            id: "victoria",
            name: "Victoria",
            lineStatuses: [{ statusSeverityDescription: "Good Service" }],
          },
        ]),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
  setStations([]);
  __resetStableValueCache();
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

afterEach(() => {
  global.fetch = realFetch;
  vi.useRealTimers();
  if (ORIGINAL_SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = ORIGINAL_SUPABASE_URL;
  if (ORIGINAL_SUPABASE_SERVICE_ROLE_KEY === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = ORIGINAL_SUPABASE_SERVICE_ROLE_KEY;
});

function mockMultiLineResponses(
  lines: { id: string; name: string; journeys: { hour: string; minute: string }[] }[],
  scheduleName: string,
  statuses: Record<string, string> = {},
): void {
  setStations([
    {
      id: "940GZZLUOXC",
      commonName: "Oxford Circus",
      distance: 0,
      lat: 51.5,
      lon: -0.12,
      lines: lines.map(({ id, name }) => ({ id, name })),
    },
  ]);
  global.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    for (const line of lines) {
      if (url.includes(`/Line/${line.id}/Timetable/`)) {
        return json({
          timetable: {
            routes: [
              {
                schedules: line.journeys.map((lastJourney) => ({
                  name: scheduleName,
                  lastJourney,
                })),
              },
            ],
          },
        });
      }
    }
    if (url.includes("/Arrivals")) return json([]);
    if (url.includes("/Status")) {
      return json(
        lines.map(({ id, name }) => ({
          id,
          name,
          lineStatuses: [{ statusSeverityDescription: statuses[id] ?? "Good Service" }],
        })),
      );
    }
    return new Response("not found", { status: 404 });
  });
}

describe("GET /api/last-train service-day frame", () => {
  it("lists the upcoming 00:28 at 00:20, not three trains that have already left", async () => {
    vi.useFakeTimers();
    // Saturday 00:20 Europe/London (BST): Friday night's service.
    vi.setSystemTime(new Date("2026-07-10T23:20:00.000Z"));
    mockMultiLineResponses(
      [
        {
          id: "victoria",
          name: "Victoria",
          journeys: [
            { hour: "22", minute: "30" },
            { hour: "23", minute: "45" },
            { hour: "24", minute: "15" },
            { hour: "24", minute: "28" },
          ],
        },
      ],
      "Friday",
    );

    const res = await GET(
      new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12", {
        headers: { "x-forwarded-for": "198.51.100.41" },
      }),
    );
    const body = await res.json();
    expect(body.departures).toEqual([
      expect.objectContaining({ lineId: "victoria", times: ["00:28"], live: false }),
    ]);
  });
});

describe("GET /api/last-train when trains are not running", () => {
  const read = async (scope = "") => (await GET(
    new Request(`http://localhost/api/last-train?lat=51.5&lng=-0.12${scope}`, {
      headers: { "x-forwarded-for": "198.51.100.42" },
    }),
  )).json();
  const journeys = [{ hour: "24", minute: "10" }];

  it.each(["", "&scope=stable"])("prints no timetable clock on Christmas Day or New Year's Eve%s, and does on 27 December", async (scope) => {
    vi.useFakeTimers();
    mockMultiLineResponses([{ id: "victoria", name: "Victoria", journeys }], "Friday Sunday", { victoria: "Planned Closure" });
    // 02:00 on Boxing Day still belongs to the Christmas Day service.
    for (const instant of ["2026-12-25T18:00:00.000Z", "2026-12-26T02:00:00.000Z"]) {
      vi.setSystemTime(new Date(instant));
      const body = await read(scope);
      expect(body).toMatchObject({ trains: [], departures: [] });
      if (!scope) expect(body.decision).toMatchObject({ decision: "train_risk", leaveByIso: null, disruptionSummary: "Victoria: Planned Closure" });
    }
    // The clock goes back here, so the kept line status is not older than a minute.
    __resetStableValueCache();
    vi.setSystemTime(new Date("2026-12-24T18:00:00.000Z"));
    mockMultiLineResponses([{ id: "victoria", name: "Victoria", journeys }], "Thursday");
    const eve = await read(scope);
    expect(eve.trains).toEqual([]);
    if (!scope) expect(eve.decision).toMatchObject({ decision: "train_risk", disruptionSummary: "Holiday timetable. Check TfL for tonight's last train." });
    vi.setSystemTime(new Date("2026-12-27T18:00:00.000Z"));
    mockMultiLineResponses([{ id: "victoria", name: "Victoria", journeys }], "Friday Sunday");
    expect((await read(scope)).trains).toMatchObject([{ clock: "00:10" }]);
    // The Tube runs all night on New Year's Eve, so an ordinary last train is wrong until 04:00.
    mockMultiLineResponses([{ id: "victoria", name: "Victoria", journeys }], "Thursday");
    for (const instant of ["2026-12-31T20:00:00.000Z", "2027-01-01T00:05:00.000Z"]) {
      vi.setSystemTime(new Date(instant));
      const newYear = await read(scope);
      expect(newYear).toMatchObject({ trains: [], departures: [] });
      if (!scope) expect(newYear.decision).toMatchObject({ decision: "train_risk", leaveByIso: null });
    }
  });

  it("prints no weekday clock on a bank holiday that moved to a Monday", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T18:00:00.000Z"));
    mockMultiLineResponses([{ id: "victoria", name: "Victoria", journeys }], "Monday");
    expect(await read()).toMatchObject({ trains: [], departures: [], decision: { decision: "train_risk", leaveByIso: null } });
    vi.setSystemTime(new Date("2026-12-29T18:00:00.000Z"));
    mockMultiLineResponses([{ id: "victoria", name: "Victoria", journeys }], "Monday Tuesday");
    expect((await read()).trains).toMatchObject([{ clock: "00:10" }]);
  });

  it("reads a Daily timetable only when TfL built it for this service day", async () => {
    vi.useFakeTimers();
    let urls: string[] = [];
    // TfL's cache says how old its answer is. A "Daily" answer holds the day it was built.
    const trainsAt = async (instant: string, age: string | null, ageAtDayAddress = age, name = "Daily") => {
      __resetStableValueCache();
      urls = [];
      vi.setSystemTime(new Date(instant));
      mockMultiLineResponses([{ id: "victoria", name: "Victoria", journeys: [{ hour: "23", minute: "52" }] }], name);
      const upstream = global.fetch;
      global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await upstream(input, init);
        const url = String(input);
        if (!url.includes("/Timetable/")) return res;
        urls.push(url);
        const sent = url.includes("day=2026-12-27") ? ageAtDayAddress : age;
        return new Response(await res.text(), { headers: sent === null ? {} : { age: sent } });
      }) as unknown as typeof fetch;
      return (await read()).trains;
    };
    // Sunday 27 December 2026, 20:00. Built at 19:00 today: one read, at the shared address.
    expect(await trainsAt("2026-12-27T20:00:00.000Z", "3600")).toMatchObject([{ clock: "23:52" }]);
    expect(urls).toHaveLength(1);
    expect(urls[0]).not.toContain("day=");
    // A named-day timetable never needs the day's own address, whatever its age.
    expect(await trainsAt("2026-12-27T20:00:00.000Z", "86000", "86000", "Sunday")).toMatchObject([{ clock: "23:52" }]);
    expect(urls).toHaveLength(1);
    // Built on Saturday evening: the app asks at the day's own address.
    expect(await trainsAt("2026-12-27T20:00:00.000Z", "86000", "5")).toMatchObject([{ clock: "23:52" }]);
    expect(urls).toHaveLength(2);
    // Saturday's last train must not show on Sunday.
    expect(await trainsAt("2026-12-27T20:00:00.000Z", "86000")).toEqual([]);
    expect(await trainsAt("2026-12-27T20:00:00.000Z", null)).toEqual([]);
    // 01:00 on Monday is still Sunday's service. An answer built after midnight can be Monday's.
    expect(await trainsAt("2026-12-28T01:00:00.000Z", "7200")).toMatchObject([{ clock: "23:52" }]);
    expect(await trainsAt("2026-12-28T01:00:00.000Z", "600")).toEqual([]);
  });

  it("does not list a predicted train on a closed line", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-12T18:00:00.000Z"));
    mockMultiLineResponses([{ id: "victoria", name: "Victoria", journeys }], "Sunday", { victoria: "Planned Closure" });
    const upstream = global.fetch;
    global.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => String(input).includes("/Arrivals")
      ? Promise.resolve(Response.json([{ lineId: "victoria", expectedArrival: "2026-07-12T18:05:00.000Z", timeToStation: 300 }]))
      : upstream(input, init)) as unknown as typeof fetch;
    expect((await read()).departures).toEqual([]);
  });

  it.each(["", "&scope=stable"])("reads a planned closure against tonight's last train%s", async (scope) => {
    vi.useFakeTimers();
    // Sunday 10:00. TfL closed the Suffragette line on this day from 04:30 until 12:30.
    vi.setSystemTime(new Date("2027-01-17T10:00:00.000Z"));
    mockMultiLineResponses([{ id: "victoria", name: "Victoria", journeys }], "Sunday");
    const upstream = global.fetch;
    let toDate = "2027-01-17T12:30:00Z";
    global.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/Arrivals")) return Response.json([{ lineId: "victoria", expectedArrival: "2027-01-17T10:05:00.000Z" }]);
      if (!url.includes("/Status")) return upstream(input, init);
      const validityPeriods = [{ fromDate: "2027-01-17T04:30:00Z", toDate, isNow: false }];
      return Response.json([{ id: "victoria", name: "Victoria", lineStatuses: [{ statusSeverityDescription: "Planned Closure", validityPeriods }] }]);
    };
    const morning = await read(scope);
    expect(morning).toMatchObject({ trains: [{ clock: "00:10" }], departures: [] });
    if (!scope) expect(morning.decision).toMatchObject({ decision: "order_one_more", disruptionSummary: null });

    __resetStableValueCache();
    for (toDate of ["2027-01-18T01:29:00Z", "2027-01-17T04:30:00Z"]) {
      expect((await read(scope)).trains).toEqual([]);
      __resetStableValueCache();
    }
  });

  it("discards unusable statuses but shares a closure among malformed rows", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-12T18:00:00.000Z"));
    mockMultiLineResponses([{ id: "victoria", name: "Victoria", journeys }], "Sunday");
    const upstream = global.fetch;
    let statuses: unknown[] = [null, { id: "victoria", lineStatuses: {} }, { id: "victoria", lineStatuses: [null] }];
    global.fetch = async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("/Status") ? Response.json(statuses) : upstream(input, init);
    expect((await read("&scope=stable")).trains).toMatchObject([{ clock: "00:10" }]);
    expect((await read()).decision.leaveBys[0]).not.toHaveProperty("goodService");

    const closure = { statusSeverityDescription: "Planned Closure" };
    statuses = [
      null,
      { id: 42, lineStatuses: [closure] },
      { id: "victoria", name: {}, lineStatuses: [null, { statusSeverityDescription: 3 }, closure] },
    ];
    expect(await read()).toMatchObject({
      trains: [], departures: [],
      decision: { decision: "train_risk", disruptionSummary: "victoria: Planned Closure" },
    });
    statuses = [];
    expect((await read("&scope=stable")).trains).toEqual([]);
  });

  it.each(["", "&scope=stable"])("shows no held timetable when every TfL read fails 45 minutes after a good read%s", async (scope) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-11T21:00:00.000Z"));
    mockLastTrainResponses("24", "30");
    const answering = global.fetch;
    const ask = () => GET(new Request(`http://localhost/api/last-train?lat=51.5&lng=-0.12${scope}`));
    expect((await (await ask()).json()).trains).toMatchObject([{ clock: "00:30" }]);

    // The line status alone fails. Arrivals still answers the live request, so its held timetable stays.
    vi.setSystemTime(new Date("2026-07-11T21:45:00.000Z"));
    global.fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes("/Status") ? new Response("down", { status: 503 }) : answering(input));
    if (!scope) expect((await (await ask()).json()).decision.leaveByIso).toBe("2026-07-11T23:30:00.000Z");

    global.fetch = vi.fn(async () => new Response("down", { status: 503 }));
    const res = await ask();
    const body = await res.json();
    expect(body).toMatchObject({ station: { id: "940GZZLUOXC" }, trains: [], departures: [], staticFallback: true });
    expect(body.error).toMatch(/Couldn't reach TfL/);
    expect(body.decision?.leaveByIso ?? null).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it.each(["", "&scope=stable"])("leaves out a closed line and keeps the open one%s", async (scope) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-12T18:00:00.000Z"));
    mockMultiLineResponses([
      { id: "victoria", name: "Victoria", journeys: [{ hour: "24", minute: "50" }] },
      { id: "central", name: "Central", journeys },
    ], "Sunday", { victoria: "Planned Closure" });
    const body = await read(scope);
    expect(body.trains).toMatchObject([{ lineId: "central", clock: "00:10" }]);
    expect(body.departures).toMatchObject([{ lineId: "central" }]);
  });
});

describe("GET /api/last-train", () => {
  it("keeps the viewer's point away from TfL", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T22:00:00.000Z"));
    mockLastTrainResponses("24", "30");

    const res = await GET(
      new Request(
        "http://localhost/api/last-train?lat=51.50741234&lng=-0.12785678",
        { headers: { "x-forwarded-for": "198.51.100.29" } },
      ),
    );

    expect(res.status).toBe(200);
    const calls = vi.mocked(global.fetch).mock.calls.map(([input]) => String(input));
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((url) => /lat=|lon=|51\.507|0\.127/.test(url))).toEqual([]);
  });

  it.each(["&scope=stable", ""])(
    "names the nearest station for a pub with none in reach, with no time, no outage wording and no TfL call (%s)",
    async (scope) => {
      setStations([]);
      pack.beyondReach = { id: "910GRICHMND", commonName: "Richmond (London) Rail Station", distance: 1715.7, lines: [] };
      global.fetch = vi.fn(async () => new Response("should not be called", { status: 500 }));

      const res = await GET(
        new Request(`http://localhost/api/last-train?lat=51.4683976&lng=-0.3245885${scope}`, {
          headers: { "x-forwarded-for": "198.51.100.28" },
        }),
      );

      // No `error`, no `staticFallback` and no decision: nothing here says that TfL failed.
      expect(await res.json()).toEqual({
        station: { id: "910GRICHMND", name: "Richmond (London) Rail Station", distanceM: 1716 },
        trains: [],
        departures: [],
        nearestPubs: [],
        generatedAt: expect.any(String),
        stationOutOfReach: true,
      });
      expect(global.fetch).not.toHaveBeenCalled();
      expect(res.headers.get("cache-control")).toBe("no-store");
    },
  );

  it("fails closed for non-London coordinates instead of querying TfL or London static stations", async () => {
    global.fetch = vi.fn(async () => new Response("should not be called", { status: 500 }));

    const res = await GET(new Request("http://localhost/api/last-train?lat=51.75&lng=-1.26"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.station).toBeNull();
    expect(body.trains).toEqual([]);
    expect(body.departures).toEqual([]);
    expect(body.nearestPubs).toEqual([]);
    expect(body.error).toMatch(/London pubs/i);
    expect(body.staticFallback).toBeUndefined();
    expect(global.fetch).not.toHaveBeenCalled();
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("does not follow off-host TfL disambiguation URIs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00.000Z"));

    setStations([
      {
        id: "940GZZLUOXC",
        commonName: "Oxford Circus",
        distance: 210,
        lat: 51.515,
        lon: -0.142,
        lines: [{ id: "victoria", name: "Victoria" }],
      },
    ]);
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("direction=outbound")) {
        return new Response(
          JSON.stringify({
            timetable: {
              routes: [
                {
                  schedules: [{ name: "Friday", lastJourney: { hour: "23", minute: "58" } }],
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/Line/victoria/Timetable/")) {
        return new Response(
          JSON.stringify({
            disambiguation: {
              disambiguationOptions: [
                { uri: "https://evil.example/Line/victoria/Timetable/940GZZLUOXC" },
                { uri: "http://api.tfl.gov.uk/Line/victoria/Timetable/940GZZLUOXC" },
                { uri: "https://api.tfl.gov.uk.evil.example/Line/victoria/Timetable/940GZZLUOXC" },
                {
                  uri: "https://api.tfl.gov.uk/Line/victoria/Timetable/940GZZLUOXC?direction=outbound",
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/Arrivals")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/Line/victoria/Status")) {
        return new Response(
          JSON.stringify([
            {
              id: "victoria",
              name: "Victoria",
              lineStatuses: [{ statusSeverityDescription: "Good Service" }],
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const res = await GET(
      new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12", {
        headers: { "x-forwarded-for": "198.51.100.10" },
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    // A listed direction with no answer leaves the earliest last train unknown: the line gets no time.
    expect(body.trains).toEqual([]);

    const calls = vi.mocked(global.fetch).mock.calls.map(([input]) => String(input));
    expect(calls.some((url) => url.includes("evil.example"))).toBe(false);
    expect(calls.some((url) => url.startsWith("http://api.tfl.gov.uk"))).toBe(false);
    expect(calls.some((url) => url.includes("direction=outbound"))).toBe(true);
  });

  it("rate-limits valid last-train lookups per hashed client IP", async () => {
    global.fetch = vi.fn(async () => new Response("service unavailable", { status: 503 }));

    const responses: Response[] = [];
    for (let i = 0; i < 21; i++) {
      responses.push(
        await GET(
          new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12", {
            headers: { "x-forwarded-for": "198.51.100.20" },
          }),
        ),
      );
    }

    expect(responses.slice(0, 20).every((res) => res.status === 200)).toBe(true);
    expect(defined(responses[20]).status).toBe(429);
    expect(await defined(responses[20]).json()).toEqual({ error: "Too many requests, slow down.", code: "RATE_LIMITED", retryable: true });
  });

  it("does not spend the live-request budget on stable prefetches", async () => {
    global.fetch = vi.fn(async () => new Response("service unavailable", { status: 503 }));

    for (let i = 0; i < 20; i++) {
      const response = await GET(
        new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12&scope=stable", {
          headers: { "x-forwarded-for": "198.51.100.21" },
        }),
      );
      expect(response.status).toBe(200);
    }

    const liveResponse = await GET(
      new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12", {
        headers: { "x-forwarded-for": "198.51.100.21" },
      }),
    );
    expect(liveResponse.status).toBe(200);
  });

  it.each(["complete", "offline", "missing minute", "bad minute", "bad hour", "wrong day", "empty"])("checks both directions before caching last trains: %s", async (outbound) => {
    vi.useFakeTimers();
    // Tuesday 22:00 Europe/London (BST).
    vi.setSystemTime(new Date("2026-07-07T21:00:00.000Z"));
    setStations([{
      id: "940GZZLUKNB", commonName: "Knightsbridge Underground Station", distance: 0, lat: 51.5, lon: -0.12,
      lines: [{ id: "piccadilly", name: "Piccadilly" }, { id: "victoria", name: "Victoria" }],
    }]);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", age: "0" } });
    const timetable = (direction: string, minute?: string, name = "Monday - Thursday", hour = "24") =>
      json({ direction, timetable: { routes: [{ schedules: [{ name, lastJourney: { hour, minute } }] }] } });
    let recovered = false;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("direction=inbound")) return timetable("inbound", "37");
      if (url.includes("direction=outbound")) {
        if (recovered || outbound === "complete") return timetable("outbound", "28");
        if (outbound === "offline" || outbound === "empty") return outbound === "empty" ? json({ timetable: { routes: [] } }) : new Response("down", { status: 503 });
        if (outbound === "bad hour") return timetable("outbound", "28", undefined, "99");
        if (outbound === "bad minute") return timetable("outbound", "60");
        return outbound === "wrong day" ? timetable("outbound", "28", "Friday") : timetable("outbound");
      }
      if (url.includes("/Line/piccadilly/Timetable/")) {
        return json({ disambiguation: { disambiguationOptions: ["outbound", "inbound", "outbound"].map((direction) => ({
          uri: `/Line/piccadilly/Timetable/940GZZLUKNB?direction=${direction}`,
        })) } });
      }
      if (url.includes("/Line/victoria/Timetable/")) return timetable("outbound", "50");
      if (url.includes("/Arrivals")) return json([{ lineId: "piccadilly", timeToStation: 120 }]);
      if (url.includes("/Status")) {
        return json(["piccadilly", "victoria"].map((id) => ({ id, name: id, lineStatuses: [{ statusSeverityDescription: "Good Service" }] })));
      }
      return new Response("not found", { status: 404 });
    });

    const read = async () => (await GET(new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12"))).json();
    const full = [{ lineId: "piccadilly", clock: "00:28", laterClock: "00:37" }, { lineId: "victoria", clock: "00:50" }];
    const body = await read();
    expect(body.trains).toMatchObject(outbound === "complete" ? full : full.slice(1));
    expect(body.departures).toContainEqual(expect.objectContaining({ lineId: "piccadilly", live: true, times: ["22:02"] }));
    expect(body.trains.at(-1)).not.toHaveProperty("laterClock");
    expect(body.decision).toMatchObject(outbound === "complete" ? { leaveByIso: "2026-07-07T23:28:00.000Z", finalLeaveByIso: "2026-07-07T23:50:00.000Z", leaveBys: [{ clock: "00:28", goodService: true }, { clock: "00:37", oneDirection: true }, { clock: "00:50" }] } : { leaveByIso: "2026-07-07T23:50:00.000Z", finalLeaveByIso: null });
    recovered = true;
    expect((await read()).trains).toMatchObject(full);
    const reads = vi.mocked(global.fetch).mock.calls.filter(([input]) => String(input).includes("direction=outbound"));
    expect(reads).toHaveLength(outbound === "complete" ? 1 : 2);
  });

  it("resolves a post-midnight last train against the prior service day", async () => {
    vi.useFakeTimers();
    // Saturday 00:15 Europe/London (BST): still Friday night's service window.
    vi.setSystemTime(new Date("2026-07-10T23:15:00.000Z"));

    setStations([
      {
        id: "940GZZLUOXC",
        commonName: "Oxford Circus",
        distance: 210,
        lat: 51.515,
        lon: -0.142,
        lines: [{ id: "victoria", name: "Victoria" }],
      },
    ]);
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/Line/victoria/Timetable/")) {
        return new Response(
          JSON.stringify({
            timetable: {
              routes: [
                {
                  schedules: [{ name: "Friday", lastJourney: { hour: "24", minute: "28" } }],
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("/Arrivals")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/Line/victoria/Status")) {
        return new Response(
          JSON.stringify([
            {
              id: "victoria",
              name: "Victoria",
              lineStatuses: [{ statusSeverityDescription: "Good Service" }],
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const prefetched = await GET(
      new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12&scope=stable"),
    );
    expect(prefetched.status).toBe(200);
    const prefetchedBody = await prefetched.json();
    expect(prefetchedBody.station?.name).toBe("Oxford Circus");
    expect(prefetchedBody.departures).toEqual([
      expect.objectContaining({ lineId: "victoria", live: false }),
    ]);
    expect(prefetchedBody.decision).toBeUndefined();
    // Time-relative departures and a service-day timetable: short shared cache.
    expect(prefetched.headers.get("cache-control")).toBe(
      "public, s-maxage=60, stale-while-revalidate=60",
    );
    let calls = vi.mocked(global.fetch).mock.calls.map(([input]) => String(input));
    expect(calls.some((url) => url.includes("/Arrivals"))).toBe(false);

    const res = await GET(new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.station?.name).toBe("Oxford Circus");
    expect(body.trains).toHaveLength(1);
    expect(body.trains[0].clock).toBe("00:28");
    expect(body.trains[0].pastMidnight).toBe(true);
    expect(body.decision.decision).not.toBe("live_data_unavailable");
    expect(body.decision.leaveByIso).toBeTruthy();
    expect(res.headers.get("cache-control")).toBe("no-store");

    calls = vi.mocked(global.fetch).mock.calls.map(([input]) => String(input));
    expect(calls.filter((url) => url.includes("/Line/victoria/Timetable/"))).toHaveLength(1);
    expect(calls.filter((url) => url.includes("/Arrivals"))).toHaveLength(1);
    expect(calls.filter((url) => url.includes("/Status"))).toHaveLength(1);
  });

  it.each([
    {
      label: "spring-forward night",
      nowIso: "2026-03-28T23:00:00.000Z",
      expectedLeaveByIso: "2026-03-29T01:57:00.000Z",
      ip: "198.51.100.31",
    },
    {
      label: "fall-back night",
      nowIso: "2026-10-24T22:00:00.000Z",
      expectedLeaveByIso: "2026-10-25T02:57:00.000Z",
      ip: "198.51.100.32",
    },
  ])(
    "calculates a post-midnight 26:57 departure across the $label",
    async ({ nowIso, expectedLeaveByIso, ip }) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(nowIso));

      mockLastTrainResponses("26", "57");

      const res = await GET(
        new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12", {
          headers: { "x-forwarded-for": ip },
        }),
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.trains[0]).toMatchObject({ clock: "02:57", pastMidnight: true });
      expect(body.decision.leaveByIso).toBe(expectedLeaveByIso);
    },
  );

  it("picks the station that is the shortest street walk, not TfL's straight-line first", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-24T20:00:00.000Z"));
    // TfL lists Leicester Square first, the nearer station along the straight
    // line. On foot Charing Cross is closer: 481 m against 545 m in
    // data/station_walk_access.json for this cell.
    mockLastTrainResponses("24", "30", [
      { id: "940GZZLULSQ", commonName: "Leicester Square", lat: 51.5113, lon: -0.1281 },
      { id: "940GZZLUCHX", commonName: "Charing Cross", lat: 51.5082, lon: -0.1247 },
    ]);

    const res = await GET(
      new Request("http://localhost/api/last-train?lat=51.509&lng=-0.129", {
        headers: { "x-forwarded-for": "198.51.100.38" },
      }),
    );
    const body = await res.json();
    expect(body.station).toMatchObject({ id: "940GZZLUCHX", name: "Charing Cross" });
    expect(body.decision.stationName).toBe("Charing Cross");
    expect(body.walkBasis).toBe("street");
    // 481 m at 4.8 km/h.
    expect(body.decision.walkMinutesEstimate).toBe(6);
  });

  it("takes the first listed station where the street table has no walk", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-24T20:00:00.000Z"));
    mockLastTrainResponses("24", "30", [
      { id: "910GSEVNSIS", commonName: "Seven Sisters Rail Station", lat: 51.582268, lon: -0.07527 },
      { id: "940GZZLUSVS", commonName: "Seven Sisters Underground Station", lat: 51.58333, lon: -0.072584 },
    ]);

    const res = await GET(
      new Request("http://localhost/api/last-train?lat=51.582&lng=-0.076", {
        headers: { "x-forwarded-for": "198.51.100.39" },
      }),
    );
    const body = await res.json();
    expect(body.station).toMatchObject({ id: "910GSEVNSIS", name: "Seven Sisters Rail Station" });
    expect(body.walkBasis).toBe("straight");
  });

  it.each([
    { tfl: "answers", statusCode: 200 },
    { tfl: "does not answer", statusCode: 503 },
  ])("separates a station with no published last train from a TfL that $tfl", async ({ statusCode }) => {
    // The Weaver line has no TfL timetable, so the route asks for none.
    setStations([
      {
        id: "910GWLTWCEN",
        commonName: "Walthamstow Central Rail Station",
        distance: 180,
        lat: 51.582919,
        lon: -0.019815,
        lines: [{ id: "weaver", name: "Weaver" }],
        lineModeGroups: [{ modeName: "overground", lineIdentifier: ["weaver"] }],
      },
    ]);
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const ok = statusCode === 200;
      if (url.includes("/Arrivals")) return new Response(ok ? "[]" : "down", { status: statusCode });
      if (url.includes("/Line/weaver/Status")) {
        const body = [{ id: "weaver", name: "Weaver", lineStatuses: [{ statusSeverityDescription: "Good Service" }] }];
        return new Response(ok ? JSON.stringify(body) : "down", { status: statusCode });
      }
      return new Response("not found", { status: 404 });
    });

    const res = await GET(
      new Request("http://localhost/api/last-train?lat=51.583&lng=-0.02", {
        headers: { "x-forwarded-for": "198.51.100.40" },
      }),
    );
    const body = await res.json();
    expect(body.station).toMatchObject({ id: "910GWLTWCEN", distanceM: 180 });
    expect(body).toMatchObject({ trains: [], departures: [] });
    expect(vi.mocked(global.fetch).mock.calls.some(([input]) => String(input).includes("/Timetable/"))).toBe(false);
    if (statusCode === 200) {
      // The card says "No last train time here tonight", not "TfL unavailable".
      expect(body.error).toBeUndefined();
      expect(body.staticFallback).toBeUndefined();
      expect(body.decision).toBeUndefined();
      expect(body.walkMinutes).toBeGreaterThan(0);
    } else {
      expect(body.error).toMatch(/Couldn't reach TfL/);
      expect(body.staticFallback).toBe(true);
      expect(body.decision.decision).toBe("live_data_unavailable");
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });
});
