import { describe, expect, it } from "vitest";

import { getHomeEndingDescription } from "@/lib/nightPresentation";
import { latestLastTrain, summariseGetHome } from "@/lib/tonightGetHome";
import type { LastTrainResult } from "@/lib/tfl";

const BASE: LastTrainResult = {
  station: { id: "940GZZLUOXC", name: "Oxford Circus", distanceM: 240 },
  trains: [
    {
      lineId: "victoria",
      lineName: "Victoria",
      colour: "#0098D4",
      clock: "00:05",
      pastMidnight: true,
    },
    {
      lineId: "bakerloo",
      lineName: "Bakerloo",
      colour: "#B36305",
      clock: "23:41",
      pastMidnight: false,
    },
  ],
  generatedAt: "2026-07-17T22:30:00.000Z",
  decision: {
    decision: "order_one_more",
    leaveByIso: "2026-07-17T23:40:00.000Z",
    stationName: "Oxford Circus",
    lineNames: ["Victoria"],
    disruptionSummary: null,
    walkMinutesEstimate: 4,
    bufferMinutes: 5,
    destinationLabel: null,
    live: true,
  },
};

describe("summariseGetHome", () => {
  it("says no trains run, or that the timetable is a holiday one, with no time", () => {
    const answer = (decision: "no_trains_tonight" | "holiday_timetable", disruptionSummary: string | null) =>
      summariseGetHome({
        ...BASE,
        trains: [],
        decision: { ...BASE.decision!, decision, leaveByIso: null, disruptionSummary },
      });
    expect(answer("no_trains_tonight", "Victoria: Planned Closure")).toEqual({
      statusLine: "Victoria: Planned Closure",
      trainLine: "No TfL trains from Oxford Circus tonight.",
    });
    expect(answer("holiday_timetable", null)).toEqual({
      statusLine: "Holiday timetable tonight.",
      trainLine: "Check TfL for the last train from Oxford Circus.",
    });
  });

  it.each(["confirm", "completed"] as const)("keeps the known Night Mode answer at %s", (stage) => {
    expect(getHomeEndingDescription("Morden", null, "no_trains_tonight", stage)).toBe("No TfL trains from Morden tonight.");
    expect(getHomeEndingDescription("Morden", null, "holiday_timetable", stage)).toBe(
      "Holiday timetable tonight. Check TfL for the last train from Morden.",
    );
  });

  it("summarises good service with the latest last train across lines", () => {
    const now = new Date("2026-07-17T20:00:00.000Z");
    const summary = summariseGetHome(BASE, now);
    expect(summary).toEqual({
      statusLine: "Victoria line good service.",
      trainLine: "Last train from Oxford Circus 00:05.",
    });
  });

  it("adds the leave-by countdown when the leave-by moment is close", () => {
    const now = new Date("2026-07-17T23:20:00.000Z"); // 20 min before leaveByIso
    const summary = summariseGetHome(BASE, now);
    expect(summary?.trainLine).toBe(
      "Last train from Oxford Circus 00:05. Leave in 20 min.",
    );
  });

  it("shows a truncated disruption note instead of good service", () => {
    const longNote =
      "Victoria line: severe delays between Brixton and Victoria while we fix a signal failure at Stockwell, tickets accepted on local buses.";
    const result: LastTrainResult = {
      ...BASE,
      decision: { ...BASE.decision!, disruptionSummary: longNote },
    };
    const summary = summariseGetHome(
      result,
      new Date("2026-07-17T20:00:00.000Z"),
    );
    expect(summary?.statusLine.length).toBeLessThanOrEqual(91);
    expect(summary?.statusLine.endsWith("…")).toBe(true);
  });

  it("returns null for the route's graceful-failure shape", () => {
    expect(
      summariseGetHome({
        station: { id: "", name: "", distanceM: 0 },
        trains: [],
        generatedAt: "2026-07-17T22:30:00.000Z",
      }),
    ).toBeNull();
    expect(
      summariseGetHome({
        error: "TfL unavailable",
      } as unknown as LastTrainResult),
    ).toBeNull();
  });
});

describe("latestLastTrain", () => {
  it("ranks in the service-day frame, so 00:40 beats 00:15 and 23:50", () => {
    const trains = [
      { lineId: "a", lineName: "A", colour: "#000", clock: "00:15", pastMidnight: true, serviceHour: 24 },
      { lineId: "b", lineName: "B", colour: "#000", clock: "23:50", pastMidnight: false, serviceHour: 23 },
      { lineId: "c", lineName: "C", colour: "#000", clock: "00:40", pastMidnight: true, serviceHour: 24 },
    ];
    expect(latestLastTrain(trains)?.clock).toBe("00:40");
  });
});
