import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/last-train/route";
import { __resetLastTrainStableCache } from "@/lib/lastTrainStableCache.server";

type Line = {
  id: string;
  name: string;
  modeName?: string;
  last?: [hour: string, minute: string];
  earlier?: [string, string];
  closed?: [from: string, to: string];
};

function mockTfl(lines: Line[], scheduleName: string, arrivals: unknown[] = [], status?: unknown): void {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/StopPoint?")) {
      const station = { id: "940GZZLUMDN", commonName: "Morden", distance: 0, lat: 51.5, lon: -0.12 };
      return Response.json({ stopPoints: [{ ...station, lines: lines.map(({ id, name }) => ({ id, name })) }] });
    }
    if (url.includes("/Arrivals")) return Response.json(arrivals);
    if (url.includes("/Status")) {
      if (status !== undefined) return Response.json(status);
      return Response.json(
        lines.map(({ id, name, closed, modeName = "tube" }) => ({
          id,
          name,
          modeName,
          lineStatuses: [
            closed
              ? {
                  statusSeverity: 4,
                  statusSeverityDescription: "Planned Closure",
                  validityPeriods: [{ fromDate: closed[0], toDate: closed[1], isNow: false }],
                }
              : { statusSeverity: 10, statusSeverityDescription: "Good Service", validityPeriods: [] },
          ],
        })),
      );
    }
    const line = lines.find(({ id }) => url.includes(`/Line/${id}/Timetable/`));
    if (!line?.last) return Response.json({});
    const schedules = (line.earlier ? [line.earlier, line.last] : [line.last]).map(
      ([hour, minute]) => ({ name: scheduleName, lastJourney: { hour, minute } }),
    );
    return Response.json({
      timetable: { routes: [{ schedules }] },
    });
  });
}

async function read(scope: string) {
  return (await GET(new Request(`http://localhost/api/last-train?lat=51.5&lng=-0.12${scope}`))).json();
}

beforeEach(() => __resetLastTrainStableCache());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("GET /api/last-train when TfL's timetable is not what runs", () => {
  const northern: Line = { id: "northern", name: "Northern", last: ["26", "59"] };
  const elizabeth: Line = { id: "elizabeth", name: "Elizabeth line", last: ["24", "20"] };

  // The closure dates are TfL's own for 25 and 26 December 2026.
  const CHRISTMAS: [string, string] = ["2026-12-25T01:30:00Z", "2026-12-25T23:59:00Z"];
  const WEEKEND: [string, string] = ["2026-11-14T04:30:00Z", "2026-11-16T01:29:00Z"];

  it.each([
    ["the first 01:20 when clocks go back", "2026-10-24T19:00:00Z", "Saturday", [{ ...elizabeth, last: ["25", "20"], closed: ["2026-10-25T00:10:00Z", "2026-10-25T00:30:00Z"] }], [], "no_trains_tonight"],
    ["a closure starting after 23:00", "2026-11-14T20:00:00Z", "Saturday", [{ ...elizabeth, closed: ["2026-11-14T23:30:00Z", "2026-11-15T03:00:00Z"] }], [], "no_trains_tonight"],
    ["Christmas afternoon", "2026-12-25T14:20:00Z", "Friday", [{ ...northern, closed: CHRISTMAS }], [], "no_trains_tonight"],
    ["00:30 after Christmas Day, when the closure has ended", "2026-12-26T00:30:00Z", "Friday", [{ ...northern, closed: CHRISTMAS }], [], "no_trains_tonight"],
    ["Boxing Day, on a line TfL calls Good Service", "2026-12-26T20:00:00Z", "Saturday", [northern], [], "holiday_timetable"],
    ["a Monday bank holiday", "2026-12-28T20:00:00Z", "Monday - Thursday", [northern], [], "holiday_timetable"],
    ["a weekend closure of one line of two", "2026-11-14T20:00:00Z", "Saturday", [northern, { ...elizabeth, closed: WEEKEND }], ["northern"], "train_risk"],
    ["01:00 on the last night of a weekend closure", "2026-11-16T01:00:00Z", "Sunday", [{ ...northern, closed: WEEKEND }], [], "no_trains_tonight"],
    ["a closure that ends in the afternoon", "2026-11-14T20:00:00Z", "Saturday", [{ ...northern, closed: ["2026-11-14T04:30:00Z", "2026-11-14T17:00:00Z"] }], ["northern"], "train_risk"],
    ["a closure next weekend", "2026-11-10T20:00:00Z", "Monday - Thursday", [{ ...northern, closed: WEEKEND }], ["northern"], "train_risk"],
    ["a National Rail line still running at a shut station", "2026-11-14T20:00:00Z", "Saturday", [{ ...elizabeth, closed: WEEKEND }, { id: "c2c", name: "c2c", modeName: "national-rail" }], [], "no_trains_tonight"],
    ["an ordinary night", "2026-11-14T20:00:00Z", "Saturday", [northern], ["northern"], "order_one_more"],
  ] as [string, string, string, Line[], string[], string][])("%s", async (_label, now, schedule, lines, trains, decision) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    mockTfl(lines, schedule);

    const stable = await read("&scope=stable");
    const live = await read("");

    for (const body of [stable, live]) {
      expect(body.trains.map((train: { lineId: string }) => train.lineId)).toEqual(trains);
      expect(body.departures.map((line: { lineId: string }) => line.lineId)).toEqual(trains);
    }
    expect(live.decision.decision).toBe(decision);
    expect(live.decision.leaveByIso === null).toBe(trains.length === 0);
  });

  it("keeps 20:05 but removes 00:20 before a 22:00 closure starts", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-14T20:00:00Z"));
    mockTfl([{ ...elizabeth, earlier: ["20", "05"], closed: ["2026-11-14T22:00:00Z", "2026-11-15T03:00:00Z"] }], "Saturday");
    for (const scope of ["&scope=stable", ""]) {
      const body = await read(scope);
      expect(body.trains).toEqual([]);
      expect(body.departures).toMatchObject([{ times: ["20:05"], live: false }]);
      if (!scope) expect(body.decision.decision).not.toBe("no_trains_tonight");
    }
  });

  it.each([
    { status: { message: "unavailable" } },
    { status: [{ ...northern, modeName: "tube", lineStatuses: [null, {
      statusSeverity: 4, statusSeverityDescription: "Planned Closure", validityPeriods: [null],
    }] }] },
  ])("keeps the timetable for unusable status $status", async ({ status }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-14T20:00:00Z"));
    mockTfl([northern], "Saturday", [], status);
    for (const scope of ["&scope=stable", ""]) {
      const body = await read(scope);
      expect(body.trains).toMatchObject([{ clock: "02:59" }]);
      expect(body.departures).toMatchObject([{ times: ["02:59"] }]);
    }
  });

  it.each([
    ["keeps live departures on a holiday", undefined, "holiday_timetable", [{ lineId: "northern", times: ["20:02"], live: true }]],
    ["ignores a predicted arrival on a line TfL has closed", ["2026-12-26T04:00:00Z", "2026-12-26T23:59:00Z"], "no_trains_tonight", []],
  ] as [string, Line["closed"], string, object[]][])("%s", async (_name, closed, decision, departures) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T20:00:00Z"));
    mockTfl([{ ...northern, closed }], "Saturday", [
      { lineId: "northern", timeToStation: 120, expectedArrival: "2026-12-26T20:02:00Z" },
    ]);
    const body = await read("");
    expect(body.trains).toEqual([]);
    expect(body.decision.decision).toBe(decision);
    expect(body.departures).toMatchObject(departures);
  });
});
