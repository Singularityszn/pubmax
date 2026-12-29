import { describe, expect, it } from "vitest";

import { lastTrainSpan, summariseGetHome } from "@/lib/tonightGetHome";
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
  it("summarises good service with the span of last trains across lines", () => {
    const now = new Date("2026-07-17T20:00:00.000Z");
    const summary = summariseGetHome(BASE, now);
    expect(summary).toEqual({
      statusLine: "Victoria line good service.",
      trainLine: "Last trains from Oxford Circus 23:41 to 00:05.",
    });
  });

  it("names one time when every last train leaves at the same time", () => {
    const summary = summariseGetHome({ ...BASE, trains: [BASE.trains[0]!] }, new Date("2026-07-17T20:00:00.000Z"));
    expect(summary?.trainLine).toBe("Last train from Oxford Circus 00:05.");
  });

  it("adds the leave-by countdown when the leave-by moment is close", () => {
    const now = new Date("2026-07-17T23:20:00.000Z"); // 20 min before leaveByIso
    const summary = summariseGetHome(BASE, now);
    expect(summary?.trainLine).toBe(
      "Last trains from Oxford Circus 23:41 to 00:05. Leave in 20 min.",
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

describe("lastTrainSpan", () => {
  it("ranks in the service-day frame, so 23:50 is first and 00:40 is last", () => {
    const trains = [
      { lineId: "a", lineName: "A", colour: "#000", clock: "00:15", pastMidnight: true, serviceHour: 24 },
      { lineId: "b", lineName: "B", colour: "#000", clock: "23:50", pastMidnight: false, serviceHour: 23 },
      { lineId: "c", lineName: "C", colour: "#000", clock: "00:40", pastMidnight: true, serviceHour: 24 },
    ];
    expect(lastTrainSpan(trains)).toEqual({ first: "23:50", last: "00:40" });
  });

  it("reads a line's later direction, as at Knightsbridge", () => {
    const piccadilly = { lineId: "piccadilly", lineName: "Piccadilly", colour: "#000", clock: "00:28", pastMidnight: true, serviceHour: 24, laterClock: "00:37" };
    expect(lastTrainSpan([piccadilly])).toEqual({ first: "00:28", last: "00:37" });
    // A later direction that runs past midnight is after an evening train on another line.
    const circle = { lineId: "circle", lineName: "Circle", colour: "#000", clock: "23:53", pastMidnight: false, serviceHour: 23, laterClock: "00:54" };
    expect(lastTrainSpan([circle, piccadilly])).toEqual({ first: "23:53", last: "00:54" });
    expect(lastTrainSpan([{ ...piccadilly, laterClock: undefined }])).toEqual({ first: "00:28", last: null });
    expect(lastTrainSpan([])).toBeNull();
  });
});
