import * as fc from "fast-check";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import { evaluateOpenState, localClock, openStateAtClock, type WeeklyOpeningHours } from "@/lib/busyness";
import { clockMinutes } from "@/lib/clock";
import { planScheduledEndMs, inviteExpiresAtIso, isPastPlanScheduledEnd } from "@/lib/inviteExpiry";
import {
  ENGLAND_WALES_BANK_HOLIDAYS, isBankHoliday, londonCivilTime, londonWallClockInstant, minutesUntilClose,
} from "@/lib/lastOrders";
import { lastOrdersOpenVenueIds, parseLastOrdersHoursPack } from "@/lib/lastOrdersList";
import { londonClockLabel, londonDayKey, londonHour, londonMsSinceMidnight } from "@/lib/londonHour";
import { londonClockInstant, londonWallParts, londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import { londonWeekOfDay } from "@/lib/londonWeek";
import { isBeforeNightServiceEnd, londonNightServiceDate } from "@/lib/nightServiceDay";
import { parseOsmOpeningHours, readOsmOpeningHours, splitHourRules } from "@/lib/osmOpeningHours";
import { minutesUntilDeparture, serviceDayTypeForDate, SERVICE_DAY_ROLLBACK_HOUR } from "@/lib/tfl";
import { dailyTimetableDay, dailyTimetableIsFor, dailyTimetablePath } from "@/lib/tflDailyTimetable";
import { tflTimetableApplies } from "@/lib/tflTimetableDays";
import { lastTrainServiceRank, latestLastTrain } from "@/lib/tonightGetHome";

import { check, hostileText, readPublicJson } from "./invariantRun";
import {
  bankHolidaysEnglandWales, CLOCK_CHANGE_DAYS, eachHour, eachMinuteOfLondonDay, FESTIVE_DAYS_OFF, hostWallDate,
  instantOfWall, londonWall, nextInstantOfClock, serviceDayOf, wallOn, ymdOf, type Wall,
} from "./londonOracle";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** One line per run, so three runs under three host time zones can be compared by eye. */
const digest = createHash("sha256");
function note(label: string, value: unknown): void {
  digest.update(`${label}=${JSON.stringify(value)};`);
}

describe("the London wall clock, against arithmetic that uses no time zone database", () => {
  const instants = [
    ...eachHour(Date.UTC(2026, 0, 1), Date.UTC(2029, 0, 1)),
    ...CLOCK_CHANGE_DAYS.flatMap((day) => eachMinuteOfLondonDay(day)),
  ];

  it(`every reader agrees at ${instants.length} instants: each hour of 2026 to 2028 and each minute of the six clock-change days`, () => {
    for (const instant of instants) {
      const wall = londonWall(instant);
      const at = new Date(instant);
      const ymd = ymdOf(wall);
      const minutes = wall.hour * 60 + wall.minute;
      const label = `${String(wall.hour).padStart(2, "0")}:${String(wall.minute).padStart(2, "0")}`;
      expect(londonWallParts(at), at.toISOString()).toEqual({
        year: wall.year, month: wall.month, day: wall.day, hour: wall.hour, minute: wall.minute, second: 0,
      });
      expect(londonMsSinceMidnight(at)).toBe(minutes * MINUTE);
      expect(londonHour(at)).toBe(wall.hour);
      expect(londonDayKey(at)).toBe(ymd);
      expect(londonDayKey(instant)).toBe(ymd);
      expect(londonClockLabel(at)).toBe(label);
      if (wall.year === 2027 || wall.minute !== 0) expect(localClock(at, "Europe/London")).toEqual({ weekday: wall.weekday, minutes });
      expect(londonCivilTime(at)).toEqual({ day: { year: wall.year, ymd, weekday: wall.weekday }, minutes });
      expect(isBeforeNightServiceEnd(at)).toBe(wall.hour < 4);
      const service = serviceDayOf(wall);
      expect(londonNightServiceDate(instant).toISOString()).toBe(`${ymdOf(service)}T12:00:00.000Z`);
    }
    note("wall", instants.length);
  });

  it("milliseconds since London midnight stay inside one day and keep the sub-second part", async () => {
    await check(fc.property(fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2029, 0, 1) }), (instant) => {
      const ms = londonMsSinceMidnight(new Date(instant));
      expect(ms).toBeGreaterThanOrEqual(0);
      expect(ms).toBeLessThan(DAY);
      expect(ms % 1000).toBe(instant % 1000);
      const wall = londonWall(instant);
      expect(Math.floor(ms / MINUTE)).toBe(wall.hour * 60 + wall.minute);
    }), 5000);
  });

  it("a wall-clock hour turns back into its own instant, and a repeated hour gives one of its two instants", () => {
    let repeated = 0;
    for (const instant of eachHour(Date.UTC(2026, 0, 1), Date.UTC(2029, 0, 1))) {
      const wall = londonWall(instant);
      const candidates = instantOfWall(wall);
      const viaWallTime = londonWallTimeToUtcMs(wall.year, wall.month, wall.day, wall.hour);
      const viaLastOrders = londonWallClockInstant(ymdOf(wall), wall.hour * 60);
      expect(candidates, new Date(instant).toISOString()).toContain(instant);
      expect(candidates).toContain(viaWallTime);
      // Last orders documents the earliest candidate, so a countdown never runs long.
      expect(viaLastOrders).toBe(Math.min(...candidates));
      if (candidates.length === 1) expect(viaWallTime).toBe(instant);
      else repeated += 1;
    }
    // Three autumn changes, and each repeated hour is met at two instants.
    expect(repeated).toBe(6);
  });

  it("the two wall-clock converters agree at every half hour of every day that is not in a changed hour", () => {
    let compared = 0;
    for (let day = Date.UTC(2026, 0, 1); day < Date.UTC(2029, 0, 1); day += DAY) {
      const date = new Date(day);
      const ymd = date.toISOString().slice(0, 10);
      for (let minutes = 0; minutes < 1440; minutes += 30) {
        const wall: Wall = {
          year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(),
          hour: Math.floor(minutes / 60), minute: minutes % 60, weekday: date.getUTCDay(),
        };
        const candidates = instantOfWall(wall);
        if (candidates.length !== 1) continue;
        const clock = `${String(wall.hour).padStart(2, "0")}:${String(wall.minute).padStart(2, "0")}`;
        expect(londonClockInstant(ymd, clock), `${ymd} ${clock}`).toBe(candidates[0]);
        expect(londonWallClockInstant(ymd, minutes), `${ymd} ${clock}`).toBe(candidates[0]);
        compared += 1;
      }
    }
    expect(compared).toBe(1096 * 48 - 3 * 2 - 3 * 2);
  });

  it("a clock or a day that is not one gives no instant, and never throws", async () => {
    await check(fc.property(hostileText, hostileText, (date, time) => {
      const instant = londonClockInstant(date, time);
      expect(instant === null || Number.isFinite(instant)).toBe(true);
      const minutes = clockMinutes(time);
      expect(typeof minutes).toBe("number");
    }), 3000);
    expect(londonClockInstant("2027-03-28", "24:00")).toBeNull();
    expect(londonClockInstant("2027-3-28", "12:00")).toBeNull();
  });

  it("the week number changes on Monday and on no other day (every day of 2026 to 2028)", () => {
    let previous = londonWeekOfDay("2025-12-31");
    for (let day = Date.UTC(2026, 0, 1); day < Date.UTC(2029, 0, 1); day += DAY) {
      const date = new Date(day);
      const week = londonWeekOfDay(date.toISOString().slice(0, 10));
      expect(week - previous, date.toISOString()).toBe(date.getUTCDay() === 1 ? 1 : 0);
      previous = week;
    }
  });
});

describe("bank holidays and the timetable", () => {
  it("the England and Wales table is the statutory rule for 2026 to 2029, substitute days included", () => {
    for (const year of [2026, 2027, 2028, 2029]) {
      expect([...ENGLAND_WALES_BANK_HOLIDAYS[year]!].sort(), String(year)).toEqual(bankHolidaysEnglandWales(year));
    }
    for (let day = Date.UTC(2026, 0, 1); day < Date.UTC(2030, 0, 1); day += DAY) {
      const ymd = new Date(day).toISOString().slice(0, 10);
      expect(isBankHoliday(ymd), ymd).toBe(bankHolidaysEnglandWales(Number(ymd.slice(0, 4))).includes(ymd));
    }
    expect(isBankHoliday("2025-12-25")).toBeNull();
    expect(isBankHoliday("2030-01-01")).toBeNull();
  });

  it("no ordinary timetable on a bank holiday or a festive day, at any hour of 2026 to 2029, with the 04:00 service day", () => {
    let off = 0;
    let skipped = 0;
    const offDays = new Set<string>();
    for (const instant of eachHour(Date.UTC(2026, 0, 1), Date.UTC(2030, 0, 1))) {
      const wall = londonWall(instant);
      const service = serviceDayOf(wall);
      const serviceYmd = ymdOf(service);
      const holiday = bankHolidaysEnglandWales(service.year).includes(serviceYmd) || FESTIVE_DAYS_OFF.has(serviceYmd.slice(5));
      // The production caller hands over a Date whose local fields read the London wall clock.
      const wallDate = hostWallDate(wall);
      if (!wallDate) {
        skipped += 1;
        continue;
      }
      expect(tflTimetableApplies(wallDate), new Date(instant).toISOString()).toBe(!holiday);
      const type = service.weekday === 0 ? "sun" : service.weekday === 5 ? "fri" : service.weekday === 6 ? "sat" : "mon-thu";
      expect(serviceDayTypeForDate(wallDate), new Date(instant).toISOString()).toBe(type);
      if (holiday) {
        off += 1;
        offDays.add(serviceYmd);
      }
    }
    // An hour the host's own clock skips cannot be handed over as a local Date. No host skips more than four a year.
    expect(skipped).toBeLessThanOrEqual(16);
    // 8 bank holidays a year, plus 24, 25, 26 December and 1 January where they are not already one.
    expect([...offDays].filter((day) => day.startsWith("2027")).sort()).toEqual([
      "2027-01-01", "2027-03-26", "2027-03-29", "2027-05-03", "2027-05-31", "2027-08-30",
      "2027-12-24", "2027-12-25", "2027-12-26", "2027-12-27", "2027-12-28",
    ]);
    expect(off).toBeGreaterThan(40 * 24 - 16);
    note("timetable", [off, offDays.size]);
  });

  it("a Daily timetable belongs to the service day that holds the instant, across clock changes and year ends", () => {
    for (const instant of eachHour(Date.UTC(2026, 0, 1), Date.UTC(2029, 0, 1))) {
      const now = new Date(instant + 17 * MINUTE);
      const wall = londonWall(now.getTime());
      const service = serviceDayOf(wall);
      const day = dailyTimetableDay(now);
      expect(day.key, now.toISOString()).toBe(ymdOf(service));
      expect(londonWall(day.builtFrom)).toMatchObject({ year: service.year, month: service.month, day: service.day, hour: 5, minute: 0 });
      expect(londonWall(day.builtBefore - 1)).toMatchObject({ day: service.day, hour: 23, minute: 59 });
      expect(day.builtFrom).toBeLessThan(day.builtBefore);
      expect(dailyTimetableIsFor(day, undefined, now.getTime())).toBe(false);
      expect(dailyTimetableIsFor(day, 0, day.builtFrom)).toBe(true);
      expect(dailyTimetableIsFor(day, 0, day.builtFrom - 1)).toBe(false);
      expect(dailyTimetableIsFor(day, 0, day.builtBefore)).toBe(false);
      expect(dailyTimetablePath("/x", day, day.builtFrom - 1)).toBe("/x");
      expect(dailyTimetablePath("/x?a=1", day, day.builtFrom)).toBe(`/x?a=1&day=${day.key}`);
    }
  });

  it("the latest last train is the one latest in the service day, whatever order the lines come in", async () => {
    const train = fc.record({
      hour: fc.integer({ min: 20, max: 27 }),
      minute: fc.integer({ min: 0, max: 59 }),
      withServiceHour: fc.boolean(),
    }).map(({ hour, minute, withServiceHour }) => ({
      clock: `${String(hour % 24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
      pastMidnight: hour >= 24,
      ...(withServiceHour ? { serviceHour: hour } : {}),
      rank: hour * 60 + minute,
    }));
    await check(fc.property(fc.array(train, { maxLength: 8 }), (trains) => {
      for (const row of trains) expect(lastTrainServiceRank(row)).toBe(row.rank);
      const latest = latestLastTrain(trains);
      const reversed = latestLastTrain(trains.toReversed());
      if (trains.length === 0) expect(latest).toBeNull();
      else {
        const top = Math.max(...trains.map((row) => row.rank));
        expect(latest!.rank).toBe(top);
        expect(reversed!.rank).toBe(top);
      }
    }));
  });

  it("minutes to a departure are real minutes, on clock-change nights too", () => {
    // 23:10, 00:28 and 02:57 on the service day's timetable, read from 22:00, 23:30, 00:10 and 03:10 London.
    const departures = [{ rank: 23 * 60 + 10 }, { rank: 24 * 60 + 28 }, { rank: 26 * 60 + 57 }];
    const readings = [22 * 60, 23 * 60 + 30, 24 * 60 + 10, 27 * 60 + 10];
    let compared = 0;
    const changes = CLOCK_CHANGE_DAYS.map((changeDay) => Date.parse(`${changeDay}T00:00:00Z`));
    for (let day = Date.UTC(2026, 0, 1); day < Date.UTC(2029, 0, 1); day += DAY) {
      if ((day / DAY) % 5 !== 0 && !changes.some((change) => Math.abs(change - day) <= 3 * DAY)) continue;
      const ymd = new Date(day).toISOString().slice(0, 10);
      for (const reading of readings) {
        const nowCandidates = instantOfWall(wallOn(ymd, reading));
        if (nowCandidates.length !== 1) continue;
        const now = nowCandidates[0]!;
        const nowWall = londonWall(now);
        for (const { rank } of departures) {
          const departureCandidates = instantOfWall(wallOn(ymd, rank));
          if (departureCandidates.length !== 1) continue;
          const minutes = minutesUntilDeparture(rank % 1440, rank >= 1440, nowWall.hour * 60 + nowWall.minute, new Date(now), Math.floor(rank / 60));
          expect(minutes, `${ymd} now ${reading} train ${rank}`).toBe((departureCandidates[0]! - now) / MINUTE);
          compared += 1;
        }
      }
    }
    expect(compared).toBeGreaterThan(250 * 12);
    expect(SERVICE_DAY_ROLLBACK_HOUR).toBe(4);
  });
});

// --- Opening hours -----------------------------------------------------------

const DAY_NAMES = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
type ModelWindow = { opens: number; closes: number };
type ModelWeek = ModelWindow[][];

function clockText(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** One semicolon rule per weekday, so no rule overrides another. A day with no window is `off` or left out. */
function osmText(week: ModelWeek, sayOff: boolean): string {
  return week.flatMap((windows, day) => {
    if (windows.length === 0) return sayOff ? [`${DAY_NAMES[day]} off`] : [];
    return [`${DAY_NAMES[day]} ${windows.map(({ opens, closes }) => `${clockText(opens)}-${clockText(closes)}`).join(",")}`];
  }).join("; ");
}

/** The model: a window on its own weekday, and the part of yesterday's window that runs past midnight. */
function modelOpen(week: ModelWeek, weekday: number, minutes: number): boolean {
  const covers = (windows: ModelWindow[], at: number) => windows.some(({ opens, closes }) => {
    const end = closes <= opens ? closes + 1440 : closes;
    return at >= opens && at < end;
  });
  return covers(week[weekday]!, minutes) || covers(week[(weekday + 6) % 7]!, minutes + 1440);
}

const modelWindow = fc.oneof(
  fc.record({ opens: fc.integer({ min: 0, max: 1439 }), closes: fc.integer({ min: 0, max: 1440 }) }),
  fc.constantFrom(
    { opens: 0, closes: 1440 }, { opens: 0, closes: 0 }, { opens: 660, closes: 1380 }, { opens: 1080, closes: 120 },
    { opens: 1439, closes: 1 }, { opens: 720, closes: 720 }, { opens: 60, closes: 120 }, { opens: 0, closes: 60 },
  ),
);
const modelWeek = fc.array(fc.array(modelWindow, { maxLength: 2 }), { minLength: 7, maxLength: 7 });

/** A winter and a summer fortnight that hold no bank holiday and no clock change. */
const ordinaryInstant = fc.oneof(
  fc.integer({ min: Date.UTC(2027, 1, 1), max: Date.UTC(2027, 1, 15) }),
  fc.integer({ min: Date.UTC(2027, 5, 7), max: Date.UTC(2027, 5, 21) }),
);

/** The two clock-change weekends of 2027, with extra weight on the changed hours. */
const changeWeekendInstant = fc.oneof(
  fc.integer({ min: Date.UTC(2027, 2, 27, 12), max: Date.UTC(2027, 2, 29) }),
  fc.integer({ min: Date.UTC(2027, 9, 30, 12), max: Date.UTC(2027, 10, 1, 12) }),
  fc.integer({ min: Date.UTC(2027, 2, 27, 23), max: Date.UTC(2027, 2, 28, 3) }),
  fc.integer({ min: Date.UTC(2027, 9, 30, 23), max: Date.UTC(2027, 9, 31, 3) }),
);

describe("opening hours", () => {
  it("the wall-clock reader follows the London clock through both 2027 changes, the repeated and the missing hour included", async () => {
    await check(fc.property(modelWeek, fc.boolean(), changeWeekendInstant, (week, sayOff, instant) => {
      const hours = parseOsmOpeningHours(osmText(week, sayOff));
      fc.pre(hours !== null);
      const wall = londonWall(instant);
      expect(evaluateOpenState({ now: new Date(instant), openingHours: hours! }), `${osmText(week, sayOff)} at ${new Date(instant).toISOString()}`)
        .toBe(modelOpen(week, wall.weekday, wall.hour * 60 + wall.minute));
    }), 4000);
  });

  it("open now matches a weekly model at any instant of a winter and a summer fortnight: across midnight, 24 hours, split days", async () => {
    await check(fc.property(modelWeek, fc.boolean(), ordinaryInstant, (week, sayOff, instant) => {
      const raw = osmText(week, sayOff);
      const wall = londonWall(instant);
      const minutes = wall.hour * 60 + wall.minute;
      const expected = modelOpen(week, wall.weekday, minutes);
      const hours = parseOsmOpeningHours(raw);
      const exact = new Date(instant);
      // The countdown counts whole minutes, so it is read on the minute. plan.counterexamples holds the last minute.
      instant = Math.floor(instant / MINUTE) * MINUTE;
      if (raw === "") {
        expect(hours).toBeNull();
        expect(minutesUntilClose(raw, new Date(instant))).toEqual({ state: "unknown", reason: "no-hours" });
        return;
      }
      expect(hours, raw).not.toBeNull();
      expect(evaluateOpenState({ now: exact, openingHours: hours! }), `${raw} at ${exact.toISOString()}`).toBe(expected);
      const answer = minutesUntilClose(raw, new Date(instant));
      expect(answer.state === "open" || answer.state === "open-all-night", `${raw} at ${new Date(instant).toISOString()} gave ${JSON.stringify(answer)}`).toBe(expected);
      if (answer.state === "open") {
        expect(answer.minutesLeft).toBeGreaterThan(0);
        expect(answer.minutesLeft).toBeLessThan(1440);
        // The countdown is real minutes: one minute before it ends the pub is open, and at its end this stretch is over.
        const close = instant + answer.minutesLeft * MINUTE;
        expect(londonClockLabel(close), `${raw} at ${new Date(instant).toISOString()}`).toBe(answer.closesAt);
        const before = minutesUntilClose(raw, new Date(close - MINUTE));
        expect(before.state === "open" && before.minutesLeft === 1, `${raw}: one minute before ${new Date(close).toISOString()} gave ${JSON.stringify(before)}`).toBe(true);
      }
    }), 4000);
  });

  it("a 24-hour venue is open at every minute of both clock-change days, the missing and the repeated hour included", () => {
    for (const raw of ["24/7", "Mo-Su 00:00-24:00", "Mo-Su 00:00-00:00", "Mo,Tu,We,Th,Fr,Sa,Su 00:00-24:00"]) {
      const hours = parseOsmOpeningHours(raw)!;
      for (const day of ["2027-03-28", "2027-10-31"]) {
        for (const instant of eachMinuteOfLondonDay(day)) {
          expect(evaluateOpenState({ now: new Date(instant), openingHours: hours }), `${raw} ${new Date(instant).toISOString()}`).toBe(true);
        }
      }
    }
    for (const instant of [...eachMinuteOfLondonDay("2027-10-31"), ...eachMinuteOfLondonDay("2027-03-28")]) {
      expect(minutesUntilClose("24/7", new Date(instant))).toEqual({ state: "open-all-night" });
      // No PH rule is stated, and neither day nor its neighbour on the far side is a bank holiday before 29 March.
      expect(minutesUntilClose("Mo-Su 00:00-24:00; PH 00:00-24:00", new Date(instant))).toEqual({ state: "open-all-night" });
    }
  });

  it("a countdown across the spring change is real minutes: 18:00-02:05 read at 00:55 GMT has 10 left", () => {
    const at = Date.UTC(2027, 2, 28, 0, 55);
    expect(minutesUntilClose("Sa 18:00-02:05", new Date(at))).toEqual({ state: "open", minutesLeft: 10, closesAt: "02:05" });
    // The autumn night is an hour longer: 23:00 to 02:00 is four real hours.
    const autumn = Date.UTC(2027, 9, 30, 22, 0);
    expect(londonClockLabel(autumn)).toBe("23:00");
    expect(minutesUntilClose("Sa 18:00-02:00", new Date(autumn))).toEqual({ state: "open", minutesLeft: 240, closesAt: "02:00" });
  });

  it("no reader throws on any string, and a string is unread or read into the seven weekdays only", async () => {
    const nearlyHours = fc.array(fc.constantFrom(
      "Mo", "Tu", "Su", "PH", "SH", "-", ",", ";", " ", "off", "24/7", "00:00", "24:00", "9:5", "25:61", "99:99", "12:00-23:00",
      "Mo-Fr 11:00-23:00", "Sa,Su 12:00-02:00", "Jan-Mar", "\"by appointment\"", "sunrise-sunset", "open", "closed", "+", "||",
    ), { maxLength: 8 }).map((parts) => parts.join(""));
    await check(fc.property(fc.oneof(hostileText, nearlyHours), ordinaryInstant, (raw, instant) => {
      splitHourRules(raw);
      const read = readOsmOpeningHours(raw);
      const parsed = parseOsmOpeningHours(raw);
      expect(read === null).toBe(parsed === null);
      if (parsed) {
        expect(Object.keys(parsed).sort()).toEqual(["0", "1", "2", "3", "4", "5", "6"]);
        const state = evaluateOpenState({ now: new Date(instant), openingHours: parsed });
        expect(typeof state).toBe("boolean");
      }
      const answer = minutesUntilClose(raw, new Date(instant));
      expect(["open", "open-all-night", "closed", "unknown"]).toContain(answer.state);
      if (answer.state === "open") expect(Number.isInteger(answer.minutesLeft) && answer.minutesLeft > 0).toBe(true);
    }), 6000);
    for (const nothing of [null, undefined, "", "   "]) {
      expect(parseOsmOpeningHours(nothing)).toBeNull();
      expect(minutesUntilClose(nothing, new Date(0))).toEqual({ state: "unknown", reason: "no-hours" });
    }
  });

  it("a day with no hours stays unknown, an empty day is closed, and unknown is never closed", async () => {
    const hours: WeeklyOpeningHours = { 1: [{ opens: "11:00", closes: "23:00" }], 2: [] };
    expect(openStateAtClock({ weekday: 1, minutes: 12 * 60 }, hours)).toBe(true);
    expect(openStateAtClock({ weekday: 2, minutes: 12 * 60 }, hours)).toBe(false);
    expect(openStateAtClock({ weekday: 3, minutes: 12 * 60 }, hours)).toBe("unknown");
    expect(openStateAtClock({ weekday: 3, minutes: 12 * 60 }, undefined)).toBe("unknown");
    await check(fc.property(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 0, max: 1439 }), (weekday, minutes) => {
      expect(openStateAtClock({ weekday, minutes }, {})).toBe("unknown");
    }), 500);
  });
});

/**
 * Where the two open-state readers part by design or by fault: the hour before the spring change
 * and the second pass of the repeated hour. plan.counterexamples.property.test.ts holds both.
 */
const CHANGED_HOURS: [number, number][] = [
  [Date.UTC(2027, 2, 28, 0), Date.UTC(2027, 2, 28, 1)],
  [Date.UTC(2027, 9, 31, 1), Date.UTC(2027, 9, 31, 2)],
];

describe("every published Last orders row", () => {
  const pack = parseLastOrdersHoursPack(readPublicJson("last_orders", "london_hours.json"))!;

  it("reads without a throw, and every window that is read carries a clock both readers accept", () => {
    expect(pack.pubs.length).toBeGreaterThan(1000);
    let unread = 0;
    for (const pub of pack.pubs) {
      const hours = readOsmOpeningHours(pub.openingHours);
      if (!hours) {
        unread += 1;
        continue;
      }
      for (const window of Object.values(hours).flat()) {
        for (const clock of [window!.opens, window!.closes]) {
          const [hour = Number.NaN, minute = Number.NaN] = clock.split(":").map(Number);
          expect(hour <= 29 && minute <= 59, `${pub.venueId} ${pub.openingHours}`).toBe(true);
        }
      }
    }
    note("unread", unread);
    // Rows that state PH or another rule the shared reader leaves alone.
    expect(unread).toBeLessThan(pack.pubs.length / 2);
  });

  it("the two open-state readers agree on every row, each quarter hour of an ordinary week and of both clock-change weekends", () => {
    const spans: [number, number][] = [
      [Date.UTC(2027, 1, 1), Date.UTC(2027, 1, 8)],
      [Date.UTC(2027, 2, 27, 12), Date.UTC(2027, 2, 28, 23)],
      [Date.UTC(2027, 9, 30, 12), Date.UTC(2027, 10, 1)],
    ];
    const read = pack.pubs.map((pub) => ({ pub, hours: parseOsmOpeningHours(pub.openingHours) }));
    const tally = { open: 0, closed: 0, unknown: 0 };
    const apart: string[] = [];
    for (const [from, to] of spans) {
      for (let instant = from; instant < to; instant += 15 * MINUTE) {
        if (CHANGED_HOURS.some(([start, end]) => instant >= start && instant < end)) continue;
        const now = new Date(instant);
        const clock = localClock(now, "Europe/London");
        for (const { pub, hours } of read) {
          const answer = minutesUntilClose(pub.openingHours, now);
          if (answer.state === "unknown") {
            tally.unknown += 1;
            continue;
          }
          const open = answer.state !== "closed";
          tally[open ? "open" : "closed"] += 1;
          if (hours && openStateAtClock(clock, hours) !== open) apart.push(`${pub.venueId} ${pub.openingHours} at ${now.toISOString()}`);
        }
      }
    }
    expect(apart.slice(0, 5)).toEqual([]);
    expect(tally.open).toBeGreaterThan(100_000);
    expect(tally.closed).toBeGreaterThan(100_000);
    note("agree", tally);
  });

  it("a countdown ends at the first instant the London clock reads the stated close: an ordinary Saturday night and the night the clocks go back", () => {
    const nights: [number, number][] = [
      [Date.UTC(2027, 1, 6, 20), Date.UTC(2027, 1, 7, 5)],
      [Date.UTC(2027, 9, 30, 20), Date.UTC(2027, 9, 31, 5)],
    ];
    let open = 0;
    // One instant for every row, then the next: the countdown reader keeps its last clock reading.
    for (const [from, to] of nights) {
      for (let instant = from; instant < to; instant += MINUTE) {
        const now = new Date(instant);
        for (const pub of pack.pubs) {
          const answer = minutesUntilClose(pub.openingHours, now);
          if (answer.state !== "open") continue;
          if (instant + answer.minutesLeft * MINUTE !== nextInstantOfClock(instant, answer.closesAt)) {
            expect.fail(`${pub.venueId} ${pub.openingHours} at ${new Date(instant).toISOString()} gave ${JSON.stringify(answer)}`);
          }
          open += 1;
        }
      }
    }
    expect(open).toBeGreaterThan(100_000);
    note("countdown", open);
  });

  it("the Last orders set holds only pubs with 30 real minutes left, and is the same set in any row order", () => {
    const now = new Date(Date.parse(`${pack.readOn}T21:30:00Z`) + 2 * DAY);
    const ids = lastOrdersOpenVenueIds(pack.pubs, now);
    expect(lastOrdersOpenVenueIds(pack.pubs.toReversed(), now)).toEqual(ids);
    for (const pub of pack.pubs) {
      const answer = minutesUntilClose(pub.openingHours, now);
      const listed = answer.state === "open-all-night" || (answer.state === "open" && answer.minutesLeft >= 30);
      if (ids.has(pub.venueId)) expect(listed, pub.venueId).toBe(true);
    }
    note("lastOrders", ids.size);
  });
});

describe("plan and invite ends", () => {
  it("an invite never outlives its plan or its own time limit, and a plan that has ended mints none", async () => {
    const start = fc.integer({ min: Date.UTC(2026, 11, 1), max: Date.UTC(2027, 11, 1) });
    await check(fc.property(start, fc.integer({ min: -3 * DAY, max: 3 * DAY }), fc.integer({ min: 1, max: 20_160 }), (startMs, offset, ttl) => {
      const startTime = new Date(startMs).toISOString();
      const now = new Date(startMs + offset);
      const end = planScheduledEndMs(startTime)!;
      const expires = inviteExpiresAtIso({ startTime, expiresInMinutes: ttl, now });
      expect(isPastPlanScheduledEnd(startTime, now)).toBe(now.getTime() >= end);
      if (now.getTime() >= end) expect(expires).toBeNull();
      else {
        const at = Date.parse(expires!);
        expect(at).toBe(Math.min(end, now.getTime() + ttl * MINUTE));
        expect(at).toBeGreaterThan(now.getTime());
      }
    }));
    expect(planScheduledEndMs("not a time")).toBeNull();
    expect(inviteExpiresAtIso({ startTime: "not a time", expiresInMinutes: 60 })).toBeNull();
    expect(isPastPlanScheduledEnd("not a time")).toBe(true);
  });
});

describe("host time zone", () => {
  it("prints one digest of every instant-based answer above, for comparison across TZ runs", () => {
    console.info(`[invariants] TZ=${process.env.TZ ?? "(host default)"} offset now ${new Date().getTimezoneOffset()} time digest ${digest.digest("hex").slice(0, 16)}`);
  });
});
