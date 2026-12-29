// CLASS: London time, the clock change and midnight.
// A London wall time names one instant in summer and in winter, a window that
// is cut at a London hour starts and ends at that hour, and the hours after
// midnight belong to the night that began the evening before.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { check } from "./support";

// An oracle that shares no code with lib/: Intl reads the London wall clock.
const LONDON = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
});
function london(at: number) {
  const parts = new Map(LONDON.formatToParts(new Date(at)).map((item) => [item.type, item.value]));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? "";
  return { year: Number(part("year")), month: Number(part("month")), day: Number(part("day")), hour: Number(part("hour")), minute: Number(part("minute")), weekday: part("weekday") };
}
/** Every instant that shows this London wall time: none in the skipped hour, two in the repeated hour. */
function londonInstants(year: number, month: number, day: number, hour: number, minute: number): number[] {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  return [wall - 3_600_000, wall].filter((at) => {
    const read = london(at);
    return read.day === new Date(wall).getUTCDate() && read.hour === new Date(wall).getUTCHours() && read.minute === minute;
  });
}
const DAY = 86_400_000;
const HOUR = 3_600_000;
const LONG_WEEKDAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long" });
const lastSunday = (year: number, month: number) => {
  const end = new Date(Date.UTC(year, month, 0));
  return Date.UTC(year, month - 1, end.getUTCDate() - end.getUTCDay(), 12);
};
// Half of the dates sit on the two nights a year when the clocks change.
const year = fc.integer({ min: 2025, max: 2029 });
const clockChangeDay = fc.tuple(year, fc.constantFrom(3, 10), fc.integer({ min: -1, max: 1 }))
  .map(([y, month, offset]) => lastSunday(y, month) + offset * DAY);
const anyDay = fc.integer({ min: Date.UTC(2025, 0, 1, 12), max: Date.UTC(2029, 11, 31, 12) }).map((at) => Math.floor(at / DAY) * DAY + DAY / 2);
const noon = fc.oneof(anyDay, clockChangeDay);
const instant = fc.tuple(noon, fc.integer({ min: -DAY / 2, max: DAY / 2 })).map(([day, offset]) => day + offset);
const dateOf = (noonUtc: number) => ({ year: new Date(noonUtc).getUTCFullYear(), month: new Date(noonUtc).getUTCMonth() + 1, day: new Date(noonUtc).getUTCDate() });

describe("London time: one instant per wall time, and the small hours belong to the night before", () => {
  it("an open-plan window starts and ends at its London hour, in summer and in winter", async () => {
    const { outPlansWindow } = await import("@/lib/out");
    await check(fc.property(instant, (now) => {
      const today = outPlansWindow("today", now);
      const tomorrow = outPlansWindow("tomorrow", now);
      const weekend = outPlansWindow("weekend", now);
      for (const edge of [today.from, today.until, tomorrow.from, tomorrow.until, weekend.until]) {
        expect(london(Date.parse(edge))).toMatchObject({ hour: 5, minute: 0 });
      }
      expect(london(Date.parse(weekend.from))).toMatchObject({ weekday: "Fri", hour: 17, minute: 0 });
      expect(london(Date.parse(weekend.until)).weekday).toBe("Sun");
      expect(Date.parse(today.from)).toBeLessThanOrEqual(now);
      expect(now).toBeLessThan(Date.parse(today.until));
      expect(tomorrow.from).toBe(today.until);
      expect(now).toBeLessThan(Date.parse(weekend.until));
      const length = (window: { from: string; until: string }) => Date.parse(window.until) - Date.parse(window.from);
      expect([23, 24, 25]).toContain(length(today) / HOUR);
      expect([23, 24, 25]).toContain(length(tomorrow) / HOUR);
      expect([35, 36, 37]).toContain(length(weekend) / HOUR);
      expect(Date.parse(weekend.until) - now).toBeLessThanOrEqual(7 * DAY + HOUR);
    }));
  });

  const evening = fc.record({ hour: fc.integer({ min: 20, max: 23 }), minute: fc.integer({ min: 0, max: 59 }), nextDay: fc.constant(false) });
  const smallHours = fc.record({ hour: fc.integer({ min: 0, max: 3 }), minute: fc.integer({ min: 0, max: 59 }), nextDay: fc.constant(true) });
  type Clock = { hour: number; minute: number; nextDay: boolean };

  // In the hour that repeats, the reader's clock may show either instant. A train keeps the first.
  async function expectRealMinutes(night: number, nowClock: Clock, trainClock: Clock, laterNow: boolean): Promise<void> {
    const { minutesUntilDeparture } = await import("@/lib/tfl");
    const at = (clock: Clock) => {
      const date = dateOf(night + (clock.nextDay ? DAY : 0));
      return londonInstants(date.year, date.month, date.day, clock.hour, clock.minute);
    };
    const nowAt = laterNow ? at(nowClock).at(-1) : at(nowClock)[0];
    const [trainAt] = at(trainClock);
    fc.pre(nowAt !== undefined && trainAt !== undefined);
    const minutes = minutesUntilDeparture(
      trainClock.hour * 60 + trainClock.minute, trainClock.nextDay, nowClock.hour * 60 + nowClock.minute,
      new Date(nowAt!), trainClock.hour + (trainClock.nextDay ? 24 : 0),
    );
    expect(minutes).toBe((trainAt! - nowAt!) / 60_000);
  }

  it("the minutes to a last train are real minutes on a clock-change night", async () => {
    await check(fc.asyncProperty(noon, evening, fc.oneof(evening, smallHours), fc.boolean(), expectRealMinutes));
  });

  it("an evening train seen from the small hours has gone, not a day away", async () => {
    await check(fc.asyncProperty(noon, smallHours, fc.oneof(evening, smallHours), fc.boolean(), expectRealMinutes));
  });

  it("an event in the small hours is part of tonight, and 04:00 starts tomorrow", async () => {
    const { vibesDay } = await import("@/lib/vibes");
    await check(fc.property(
      noon, fc.integer({ min: 17, max: 23 }), fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 59 }), fc.integer({ min: 0, max: 59 }), fc.boolean(),
      (night, eveningHour, lateHour, minute, lateMinute, readLate) => {
        const today = dateOf(night);
        const next = dateOf(night + DAY);
        const [evening] = londonInstants(today.year, today.month, today.day, eveningHour, minute);
        const [late] = londonInstants(next.year, next.month, next.day, lateHour, lateMinute);
        const [dayEnd] = londonInstants(next.year, next.month, next.day, 4, 0);
        const [nextEvening] = londonInstants(next.year, next.month, next.day, 20, minute);
        fc.pre(evening !== undefined && late !== undefined && dayEnd !== undefined && nextEvening !== undefined);
        const now = readLate ? late! : evening!;
        const iso = (at: number) => new Date(at).toISOString();
        expect(vibesDay(iso(late!), now)).toEqual({ label: "Tonight", weekday: LONG_WEEKDAY.format(new Date(evening!)) });
        expect(vibesDay(iso(evening!), now).label).toBe("Tonight");
        expect(vibesDay(iso(dayEnd!), now).label).toBe("Tomorrow");
        expect(vibesDay(iso(nextEvening!), now).label).toBe("Tomorrow");
      },
    ));
  });

  it("a plan that ends after midnight says which day it ends on", async () => {
    const { planEndLabel } = await import("@/lib/planWhen");
    const pad = (value: number) => String(value).padStart(2, "0");
    await check(fc.property(noon, fc.integer({ min: 12, max: 23 }), fc.integer({ min: 0, max: 59 }), fc.integer({ min: 1, max: 8 }), fc.integer({ min: 0, max: 90 }),
      (day, hour, minute, stops, walkMinutes) => {
        const date = dateOf(day);
        const label = planEndLabel(`${date.year}-${pad(date.month)}-${pad(date.day)}T${pad(hour)}:${pad(minute)}`, stops, walkMinutes);
        const clock = /^About (\d{1,2}):(\d{2}) (am|pm)(.*)$/.exec(label ?? "");
        expect(clock).not.toBeNull();
        const endHour = (Number(clock![1]) % 12) + (clock![3] === "pm" ? 12 : 0);
        const endsNextDay = endHour * 60 + Number(clock![2]) < hour * 60 + minute;
        const next = new Date(Date.UTC(date.year, date.month - 1, date.day + 1));
        const nextDayNumber = new RegExp(`\\b${next.getUTCDate()}\\b`);
        expect(nextDayNumber.test(clock![4]!)).toBe(endsNextDay);
      },
    ));
  });
});
