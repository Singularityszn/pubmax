import { promises as fs } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/last-train/route";
import { __resetStableValueCache } from "@/lib/stableValueCache.server";
import {
  getPricedVenues,
  resetVenuePriceIndexForTests,
} from "@/lib/venuePriceIndex";

// The route picks its stations from the bundled pack. Each test names its own.
const pack = vi.hoisted(() => ({ stations: [] as object[] }));
vi.mock("@/lib/tflStations.server", () => ({ nearestTflStations: () => pack.stations, nearestTflStationAtAnyDistance: () => null }));
function setStations(stations: object[]): void {
  pack.stations = stations;
}

const realFetch = global.fetch;
const originalSupabaseUrl = process.env.SUPABASE_URL;
const originalSupabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function mockFastStationResponse(): void {
  setStations([
    {
      id: "940GZZLUOXC",
      commonName: "Oxford Circus",
      distance: 120,
      lat: 51.515,
      lon: -0.141,
      lines: [],
    },
  ]);
  global.fetch = vi.fn(() => Promise.resolve(new Response("not found", { status: 404 })));
}

describe("GET /api/last-train latency boundary", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T22:00:00.000Z"));
    __resetStableValueCache();
    resetVenuePriceIndexForTests();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  afterEach(() => {
    global.fetch = realFetch;
    if (originalSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = originalSupabaseUrl;
    if (originalSupabaseServiceRoleKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalSupabaseServiceRoleKey;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("starts the reads together and gives an honest answer within two seconds when TfL stalls", async () => {
    const calls: string[] = [];
    setStations([
      {
        id: "940GZZLUOXC",
        commonName: "Oxford Circus",
        distance: 120,
        lat: 51.515,
        lon: -0.141,
        lines: [
          { id: "victoria", name: "Victoria" },
          { id: "central", name: "Central" },
        ],
      },
    ]);
    global.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      return new Promise<Response>((resolve, reject) => {
        const abort = () => reject(new DOMException("upstream aborted", "AbortError"));
        if (init?.signal?.aborted) {
          abort();
          return;
        }
        init?.signal?.addEventListener("abort", abort, { once: true });
        setTimeout(() => resolve(new Response("upstream still pending", { status: 503 })), 30_000);
      });
    });

    let response: Response | undefined;
    const request = GET(
      new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12", {
        headers: { "x-forwarded-for": "198.51.100.91" },
      }),
    ).then((result) => {
      response = result;
      return result;
    });

    await vi.advanceTimersByTimeAsync(2_000);
    const settledWithinBudget = response !== undefined;

    // If a regression removes the deadline, let the route finish its timeout
    // path so this test remains deterministic while the red assertion records
    // the missed budget.
    await vi.advanceTimersByTimeAsync(30_000);
    const completed = await request;
    const body = await completed.json();

    expect(settledWithinBudget).toBe(true);
    expect(body.station).toEqual(
      expect.objectContaining({ id: "940GZZLUOXC", name: "Oxford Circus" }),
    );
    expect(body.staticFallback).toBe(true);
    expect(body.error).toMatch(/Couldn't get train times/i);
    expect(body.trains).toEqual([]);
    expect(body.departures).toEqual([]);
    expect(body.decision.decision).toBe("live_data_unavailable");
    expect(completed.headers.get("cache-control")).toBe("no-store");
    expect(calls.some((url) => url.includes("/Line/victoria/Timetable/"))).toBe(true);
    expect(calls.some((url) => url.includes("/Line/central/Timetable/"))).toBe(true);
    expect(calls.some((url) => url.includes("/StopPoint/940GZZLUOXC/Arrivals"))).toBe(true);
    expect(calls.some((url) => url.includes("/Line/victoria%2Ccentral/Status"))).toBe(true);
    // One status read, one Arrivals read for both lines and one timetable for each line.
    expect(calls).toHaveLength(4);
  });

  it("reads a timetable with no train today once a service day, and never keeps a failed or older answer", async () => {
    setStations([{
      id: "940GZZDLABR", commonName: "Abbey Road DLR Station", distance: 120, lat: 51.515, lon: -0.141,
      lines: [{ id: "dlr", name: "DLR" }],
    }]);
    const weekdays = "Monday - Friday";
    let shared = { name: weekdays, age: 3_600 };
    let atDayAddress: { name: string; age: number } | null = null;
    let reads = 0;
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/Status")) return Response.json([{ id: "dlr", name: "DLR", lineStatuses: [{ statusSeverityDescription: "Good Service" }] }]);
      if (!url.includes("/Timetable/")) return Response.json([]);
      reads += 1;
      const sent = url.includes("day=") ? atDayAddress : shared;
      if (!sent) return new Response("down", { status: 503 });
      return Response.json(
        { direction: "inbound", timetable: { routes: [{ schedules: [{ name: sent.name, lastJourney: { hour: "24", minute: "10" } }] }] } },
        { headers: { age: String(sent.age) } },
      );
    });
    const view = async () => {
      reads = 0;
      const body = await (await GET(new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12"))).json();
      return { reads, clocks: body.trains.map((train: { clock: string }) => train.clock), decision: body.decision?.decision };
    };
    const none = { clocks: [], decision: undefined };

    // Saturday 21:00. TfL built the answer today and it holds weekdays only.
    vi.setSystemTime(new Date("2026-07-11T20:00:00.000Z"));
    expect(await view()).toMatchObject({ reads: 1, clocks: [] });
    expect(await view()).toEqual({ reads: 0, ...none });
    // Sunday asks again. TfL's copy is Saturday's and the day's own address fails: nothing is kept.
    vi.setSystemTime(new Date("2026-07-12T20:00:00.000Z"));
    shared = { name: weekdays, age: 80_000 };
    expect(await view()).toMatchObject({ reads: 2, clocks: [], decision: "live_data_unavailable" });
    // The day's own address answers with Sunday's train, which the older copy did not hold.
    atDayAddress = { name: "Sunday", age: 0 };
    expect(await view()).toMatchObject({ reads: 2, clocks: ["00:10"] });
    expect(await view()).toMatchObject({ reads: 0, clocks: ["00:10"] });
  });

  it("uses warm nearest-pub data without another dataset read", async () => {
    resetVenuePriceIndexForTests();
    const warmVenues = await getPricedVenues();
    expect(warmVenues.length).toBeGreaterThan(0);
    const readFile = vi.spyOn(fs, "readFile");
    mockFastStationResponse();

    const response = await GET(
      new Request("http://localhost/api/last-train?lat=51.5&lng=-0.12", {
        headers: { "x-forwarded-for": "198.51.100.97" },
      }),
    );
    const body = await response.json();

    expect(body.nearestPubs).toHaveLength(3);
    expect(readFile).not.toHaveBeenCalled();
  });
});
