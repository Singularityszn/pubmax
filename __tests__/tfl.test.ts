import { describe, it, expect } from "vitest";
import { tflServiceDayType } from "@/lib/tflTimetableDays";

import {
  dayTypeForDate,
  serviceDayTypeForDate,
  minutesUntilDeparture,
  matchesDayType,
  formatLastJourney,
  computeLastPintDecision,
  walkMinutesForKm,
  buildLastPintShareText,
  type LastPintDecisionInput,
} from "@/lib/tfl";

describe("matchesDayType", () => {
  it("matches the real TfL schedule names case-insensitively", () => {
    expect(matchesDayType("Monday - Thursday", "mon-thu")).toBe(true);
    expect(matchesDayType("Friday", "fri")).toBe(true);
    expect(matchesDayType("Saturday", "sat")).toBe(true);
    const saturday = "Saturday (also Good Friday)";
    expect(matchesDayType(saturday, "sat")).toBe(true);
    expect(matchesDayType(saturday, "fri")).toBe(false);
    expect(matchesDayType("GOOD FRIDAY", "fri")).toBe(false);
    expect(matchesDayType(saturday, tflServiceDayType(new Date(2027, 2, 26, 20)))).toBe(true);
    expect(matchesDayType(saturday, tflServiceDayType(new Date(2027, 2, 20, 0, 15)))).toBe(false);
    expect(tflServiceDayType(new Date(2027, 2, 27, 3, 59))).toBe("good-fri");
    expect(tflServiceDayType(new Date(2027, 2, 27, 4))).toBe("sat");
    expect(matchesDayType("Friday (except Good Friday)", "good-fri")).toBe(false);
    expect(matchesDayType("Friday", "good-fri")).toBe(false);
    expect(matchesDayType("Friday (except Good Friday)", "fri")).toBe(true);
    expect(matchesDayType("Sunday", "sun")).toBe(true);
    expect(matchesDayType("MONDAY - THURSDAY", "mon-thu")).toBe(true);
  });
});

describe("formatLastJourney", () => {

  it("rolls hour 24 to 00 and flags past-midnight", () => {
    expect(formatLastJourney({ hour: 24, minute: 28 })).toEqual({
      clock: "00:28",
      pastMidnight: true,
    });
  });
});

describe("walkMinutesForKm", () => {
  it("converts a straight-line distance to minutes at the walking pace", () => {
    // 4.8 km/h -> 1km takes 12.5min, rounded to 13.
    expect(walkMinutesForKm(1)).toBe(13);
    // 0.4km at 4.8km/h = 5min exactly.
    expect(walkMinutesForKm(0.4)).toBe(5);
  });
});

describe("computeLastPintDecision", () => {
  const now = new Date("2026-07-10T22:00:00Z"); // fixed instant for leaveByIso maths

  const baseInput: LastPintDecisionInput = {
    minutesUntilLastTrain: 0,
    walkMinutesEstimate: 5,
    stationName: "Angel",
    lineNames: ["Northern"],
    disruptionOnNeededLine: false,
    now,
  };

  it("returns live_data_unavailable when TfL couldn't be reached (live: false)", () => {
    const result = computeLastPintDecision({ ...baseInput, live: false });
    expect(result.decision).toBe("live_data_unavailable");
    expect(result.leaveByIso).toBeNull();
    expect(result.live).toBe(false);
  });

  it("returns train_risk just under the margin = 5 boundary", () => {
    const result = computeLastPintDecision({ ...baseInput, minutesUntilLastTrain: 14 });
    expect(result.decision).toBe("train_risk");
  });

  it("returns train_risk on disruption even with a huge margin", () => {
    const result = computeLastPintDecision({
      ...baseInput,
      minutesUntilLastTrain: 120,
      disruptionOnNeededLine: true,
      disruptionSummary: "Northern: Severe Delays",
    });
    expect(result.decision).toBe("train_risk");
    expect(result.disruptionSummary).toBe("Northern: Severe Delays");
  });

  it("handles an after-midnight last train (large minutesUntilLastTrain) for leaveByIso", () => {
    // e.g. it's 23:50 and the last train (tomorrow's small hours) is 130 minutes away.
    const result = computeLastPintDecision({
      ...baseInput,
      minutesUntilLastTrain: 130,
      walkMinutesEstimate: 10,
      now: new Date("2026-07-10T23:50:00Z"),
    });
    // 23:50Z + (130 - 10) = +120min = 01:50Z the next day.
    expect(result.leaveByIso).toBe("2026-07-11T01:50:00.000Z");
    expect(result.decision).toBe("order_one_more");
  });
});

// --- C1: service-day rollback (00:00–04:00 belongs to the previous day) -------
// serviceDayTypeForDate reads LOCAL hours (mirroring lib route's londonNow()),
// so we build Dates with the local-time constructor for determinism across CI TZ.
describe("serviceDayTypeForDate — before ~04:00 resolves to the previous service day", () => {
  it("00:15 Saturday picks Friday's late service (the still-running trains)", () => {
    // 2026-07-11 is a Saturday; 00:15 local is still Friday night's service.
    const sat0015 = new Date(2026, 6, 11, 0, 15);
    expect(dayTypeForDate(sat0015)).toBe("sat"); // raw weekday would be wrong
    expect(serviceDayTypeForDate(sat0015)).toBe("fri"); // rolled back correctly
  });

  it("just before 04:00 still rolls back, at/after 04:00 does not", () => {
    // Sunday 2026-07-12: 03:59 is still Saturday's service, 04:00 is Sunday's.
    expect(serviceDayTypeForDate(new Date(2026, 6, 12, 3, 59))).toBe("sat");
    expect(serviceDayTypeForDate(new Date(2026, 6, 12, 4, 0))).toBe("sun");
  });
});

// --- C2: minutes-until-departure keyed on ACTUAL now, not a static flag -------
describe("minutesUntilDeparture — wrap decided by now, not the timetable flag", () => {
  it("a 00:30 past-midnight train, checked at 00:45, reads as DEPARTED (negative), not ~24h", () => {
    // now = 00:45 (45 min after midnight), departure = 00:30 (30), pastMidnight=true.
    const mins = minutesUntilDeparture(30, true, 45);
    expect(mins).toBe(-15); // gone 15 minutes ago — NOT +1425
    expect(mins).toBeLessThan(0);
  });
});

// LIB-D1: between 00:00 and 04:00 London the service day is YESTERDAY, so an
// evening (hour<24) departure checked in the small hours has already left. It
// used to be placed on today's date and read as ~22h away.
describe("minutesUntilDeparture — evening trains seen from the small hours", () => {

  it("plain path: a 23:50 train is gone at 03:59 and is tonight's train again at 04:00", () => {
    expect(minutesUntilDeparture(23 * 60 + 50, false, 3 * 60 + 59)).toBe(-249);
    expect(minutesUntilDeparture(23 * 60 + 50, false, 4 * 60)).toBe(1190);
  });

  describe("fall-back night 2026-10-25 (02:00 BST -> 01:00 GMT)", () => {
    it("a 23:00 train at the first 01:30 (BST) left 150 real minutes ago", () => {
      const now = new Date("2026-10-25T00:30:00Z");
      expect(minutesUntilDeparture(23 * 60, false, 90, now, 23)).toBe(-150);
    });
  });

  describe("spring-forward night 2027-03-28 (01:00 GMT -> 02:00 BST)", () => {

    it("a 23:00 train at 02:30 BST left 150 real minutes ago", () => {
      const now = new Date("2027-03-28T01:30:00Z");
      expect(minutesUntilDeparture(23 * 60, false, 150, now, 23)).toBe(-150);
    });
  });
});

// --- Last Pint Guardian: "send to crew" share (issue #45 remaining item) -----
describe("buildLastPintShareText", () => {
  it("tells friends to sort another way home when the line is closed", () => {
    expect(buildLastPintShareText({ decision: "train_risk", stationName: "Angel", leaveByClock: null, modeWord: "train" }))
      .toContain("No last train time from Angel tonight. Check TfL and sort a backup way home.");
  });

  it("degrades honestly when live data was unavailable (no invented time)", () => {
    const text = buildLastPintShareText({
      decision: "live_data_unavailable",
      stationName: "Angel",
      leaveByClock: null,
      modeWord: "train",
    });
    expect(text).toContain("Couldn't check live times");
    expect(text).not.toContain("Leave by");
  });
});
