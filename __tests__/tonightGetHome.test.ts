import { describe, expect, it } from "vitest";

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
  it("never claims good service when TfL gave no line status", () => {
    const summary = summariseGetHome(BASE, new Date("2026-07-17T20:00:00.000Z"));
    expect(summary).toEqual({
      statusLine: "We couldn't check the Victoria line for delays.",
      trainLine: "Last train from Oxford Circus 00:05. Leave by 00:40.",
    });
  });

  it("adds the leave-by countdown when the leave-by moment is close", () => {
    const now = new Date("2026-07-17T23:20:00.000Z"); // 20 min before leaveByIso
    const summary = summariseGetHome(BASE, now);
    expect(summary?.trainLine).toBe(
      "Last train from Oxford Circus 00:05. Leave by 00:40, 20 min left.",
    );
  });

  it("says when the time to leave has passed", () => {
    expect(summariseGetHome(BASE, new Date("2026-07-17T23:42:00.000Z"))?.trainLine)
      .toBe("Last train from Oxford Circus 00:05. The time to leave has passed.");
  });

  it("names the next last train a person can still catch", () => {
    const decision = { ...BASE.decision!, leaveBys: [
      { lineName: "Central", clock: "00:41", leaveByIso: "2026-07-17T23:36:00.000Z" },
      { lineName: "Victoria", clock: "00:52", goodService: true as const, leaveByIso: "2026-07-17T23:47:00.000Z", oneDirection: true as const },
    ] };
    const line = (now: string) => summariseGetHome({ ...BASE, decision }, new Date(now));
    expect(line("2026-07-17T23:30:00.000Z")).toEqual({
      statusLine: "We couldn't check the Central line for delays.",
      trainLine: "Last Central line train from Oxford Circus 00:41. Leave by 00:36, 6 min left.",
    });
    expect(line("2026-07-17T23:40:00.000Z")).toEqual({
      statusLine: "Victoria line good service.",
      trainLine: "Last Victoria line train from Oxford Circus 00:52, one direction only. Leave by 00:47, 7 min left.",
    });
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
