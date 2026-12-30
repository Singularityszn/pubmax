import { describe, expect, it } from "vitest";

import {
  currentLastTrainState,
  lastRideTimingCopy,
  lastTrainRequestKey,
  type LastTrainCardState,
} from "@/components/map/LastTrainCard";
import type { LastTrainResult, NextDepartures } from "@/lib/tfl";

function departure(overrides: Partial<NextDepartures>): NextDepartures {
  return {
    lineId: "northern",
    lineName: "Northern",
    colour: "#000000",
    times: ["23:42"],
    live: false,
    ...overrides,
  };
}

function lastTrainResult(stationName: string): LastTrainResult {
  return {
    station: { id: stationName.toLowerCase(), name: stationName, distanceM: 120 },
    trains: [
      {
        lineId: "northern",
        lineName: "Northern",
        colour: "#000000",
        clock: "00:12",
        pastMidnight: true,
      },
    ],
    generatedAt: "2026-07-08T20:00:00.000Z",
    departures: [departure({ live: true })],
    decision: {
      decision: "order_one_more",
      leaveByIso: "2026-07-08T23:57:00.000Z",
      stationName,
      lineNames: ["Northern"],
      disruptionSummary: null,
      walkMinutesEstimate: 3,
      bufferMinutes: 5,
      destinationLabel: "High Barnet",
      live: true,
    },
    nearestPubs: [],
  };
}

describe("LastTrainCard", () => {
  it("only describes times shown at a London station", () => {
    const liveOnly = { ...lastTrainResult("Oxford Circus"), trains: [] };
    const first = { ...liveOnly, decision: undefined, departures: [] };
    expect(lastRideTimingCopy("london", first)).toEqual({
      note: "No last train time here tonight. Check TfL before you head out.",
    });
    expect(lastRideTimingCopy("london", liveOnly)).toEqual({
      provenance: "Live departures from TfL.",
    });
    // No station in reach is not an outage and not a missing timetable.
    expect(lastRideTimingCopy("london", { ...first, stationOutOfReach: true })).toEqual({
      note: "No Tube, Overground, DLR or Elizabeth line station is a short walk from here. Check TfL before you head out.",
    });
  });

  it("hides a ready result from the previous venue while the new venue is loading", () => {
    const oldRequest = lastTrainRequestKey({
      lat: 51.515,
      lng: -0.142,
      venueName: "The Old Pub",
    });
    const nextRequest = lastTrainRequestKey({
      lat: 51.503,
      lng: -0.075,
      venueName: "The Next Pub",
    });
    const previousReadyState: LastTrainCardState = {
      status: "ready",
      requestKey: oldRequest,
      data: lastTrainResult("Oxford Circus"),
    };

    expect(currentLastTrainState(previousReadyState, nextRequest)).toEqual({ status: "loading" });
  });

  it("keeps the current venue result visible", () => {
    const requestKey = lastTrainRequestKey({
      lat: 51.515,
      lng: -0.142,
      venueName: "The Current Pub",
    });
    const readyState: LastTrainCardState = {
      status: "ready",
      requestKey,
      data: lastTrainResult("Oxford Circus"),
    };

    expect(currentLastTrainState(readyState, requestKey)).toBe(readyState);
  });
});
