import { describe, expect, it } from "vitest";

import { evaluateOpenState } from "@/lib/busyness";
import { parseOsmOpeningHours } from "@/lib/osmOpeningHours";
import {
  ENGLAND_WALES_BANK_HOLIDAYS,
  minutesUntilClose,
} from "@/lib/lastOrders";

// Friday 30 October 2026 is after the clocks went back, so London is on GMT
// and a `Z` instant is the London wall clock.
const FRIDAY_2245 = new Date("2026-10-30T22:45:00Z");
const SATURDAY_0100 = new Date("2026-10-31T01:00:00Z");

describe("minutesUntilClose", () => {
  it.each([
    { raw: "Mo-Su 12:00-23:00, Fr off", now: "2026-10-30T18:00:00Z" },
    { raw: "Mo-Su 12:00-23:00, Fr off, Sa 10:00-12:00", now: "2026-10-30T18:00:00Z" },
    { raw: "Mo-Su 12:00-23:00; PH 12:00-23:00, PH off", now: "2026-12-25T18:00:00Z" },
  ])("keeps an explicit comma closure closed: $raw", ({ raw, now }) => {
    expect(minutesUntilClose(raw, new Date(now))).toEqual({ state: "closed" });
  });

  it.each([
    {
      name: "The Hampton",
      raw: "Mo-We 07:00-23:00, Th 07:00-23:59, Fr-Su 12:00-02:00, Fr,Sa 07:00-11:59, Su 07:00-21:00",
      now: "2026-10-30T22:00:00Z",
      minutesLeft: 240,
      closesAt: "02:00",
    },
    {
      name: "The Fox and Hounds",
      raw: "Tu-Fr 12:00-14:15, Tu-Fr 16:30-23:00; Sa 15:00-23:00; Su 15:00-22:00; Mo 17:00-22:30",
      now: "2026-10-27T13:00:00Z",
      minutesLeft: 75,
      closesAt: "14:15",
    },
    {
      name: "The Boogaloo",
      raw: "Mo-We 12:00-24:00, Th 12:00-24:00, Fr 00:00-01:00,12:00-24:00, Sa 00:00-02:00, Sa 10:00-24:00, Su 00:00-02:00, Su 10:00-24:00",
      now: "2026-10-31T01:00:00Z",
      minutesLeft: 60,
      closesAt: "02:00",
    },
  ])("keeps comma-added windows open at $name", ({ raw, now, minutesLeft, closesAt }) => {
    expect(minutesUntilClose(raw, new Date(now))).toEqual({ state: "open", minutesLeft, closesAt });
  });

  it("keeps yesterday's window open past midnight, written as 26:30", () => {
    expect(minutesUntilClose("Mo-Th 11:00-24:00; Fr 11:00-26:30; Sa-Su 11:00-23:00", SATURDAY_0100)).toEqual({
      state: "open",
      minutesLeft: 90,
      closesAt: "02:30",
    });
  });

  it("is closed after the stated close, and on a day the string leaves out", () => {
    expect(minutesUntilClose("Mo-Su 12:00-22:00", FRIDAY_2245)).toEqual({ state: "closed" });
    expect(minutesUntilClose("Mo-Th 12:00-23:00", FRIDAY_2245)).toEqual({ state: "closed" });
    expect(minutesUntilClose("Mo-Th 12:00-23:00; Fr off", FRIDAY_2245)).toEqual({ state: "closed" });
  });

  it("is unknown with no hours, and with a rule it does not read", () => {
    expect(minutesUntilClose(null, FRIDAY_2245)).toEqual({ state: "unknown", reason: "no-hours" });
    expect(minutesUntilClose("  ", FRIDAY_2245)).toEqual({ state: "unknown", reason: "no-hours" });
    expect(minutesUntilClose("Mo-Su 12:00-23:00; Dec 25 off", FRIDAY_2245)).toEqual({
      state: "unknown",
      reason: "unreadable",
    });
    expect(minutesUntilClose("Mo-Fr 12:00+", FRIDAY_2245)).toEqual({ state: "unknown", reason: "unreadable" });
    expect(minutesUntilClose('Mo-Su 12:00-23:00 "ring first"', FRIDAY_2245)).toEqual({
      state: "unknown",
      reason: "unreadable",
    });
    expect(minutesUntilClose("Mo-Fr 12:00-23:00; SH off", FRIDAY_2245)).toEqual({
      state: "unknown",
      reason: "unreadable",
    });
  });

  it("keeps a skipped closing time open until the clock jumps forward", () => {
    const now = new Date("2027-03-27T23:45:00Z");
    for (const closesAt of ["01:00", "01:30", "01:59"]) {
      expect(minutesUntilClose(`Sa 18:00-${closesAt}`, now)).toEqual({ state: "open", minutesLeft: 75, closesAt });
    }
    expect(minutesUntilClose("Sa 18:00-02:05", now)).toEqual({ state: "open", minutesLeft: 80, closesAt: "02:05" });
  });

  it("does not reopen a pub when the clock repeats its closing hour", () => {
    const raw = "Mo-Su 12:00-01:30";
    const openingHours = parseOsmOpeningHours(raw)!;
    for (const [instant, open] of [["2027-10-31T00:15Z", true], ["2027-10-31T01:15Z", false]] as const) {
      const now = new Date(instant);
      expect(minutesUntilClose(raw, now).state).toBe(open ? "open" : "closed");
      expect(evaluateOpenState({ now, openingHours })).toBe(open);
    }
    const reopened = "Su 01:30-03:00";
    const repeated = new Date("2027-10-31T01:15Z");
    expect(evaluateOpenState({ now: repeated, openingHours: parseOsmOpeningHours(reopened)! })).toBe(true);
    expect(minutesUntilClose(reopened, repeated)).toEqual({ state: "open", minutesLeft: 105, closesAt: "03:00" });
    const later = parseOsmOpeningHours("Mo-Su 12:00-02:00")!;
    expect(evaluateOpenState({ now: new Date("2027-10-31T01:15Z"), openingHours: later })).toBe(true);
  });

  describe("bank holidays", () => {
    // Monday 31 August 2026, the summer bank holiday. London is on BST, so
    // 21:45 UTC is 22:45 on the wall clock.
    const BANK_HOLIDAY_2245 = new Date("2026-08-31T21:45:00Z");

    it("uses the PH rule on a bank holiday", () => {
      expect(minutesUntilClose("Mo-Sa 12:00-23:30; Su,PH 12:00-23:00", BANK_HOLIDAY_2245)).toEqual({
        state: "open",
        minutesLeft: 15,
        closesAt: "23:00",
      });
    });

    it("is unknown on a bank holiday the string says nothing about", () => {
      expect(minutesUntilClose("Mo-Su 12:00-23:30", BANK_HOLIDAY_2245)).toEqual({
        state: "unknown",
        reason: "holiday-hours-unstated",
      });
    });
  });
});

describe("the calendar", () => {
  it("holds this year and next, so Last orders never goes blank on 1 January", () => {
    // Deliberately reads the REAL clock. Out of the calendar every pub's hours
    // are unknown and the list empties, so this fails a full year early: on
    // 1 January 2027 it asks for 2028. Add the next year from
    // https://www.gov.uk/bank-holidays to ENGLAND_WALES_BANK_HOLIDAYS.
    const year = new Date().getUTCFullYear();
    for (const needed of [year, year + 1]) {
      expect(ENGLAND_WALES_BANK_HOLIDAYS[needed], `bank holidays for ${needed}`).toBeDefined();
    }
  });
});
