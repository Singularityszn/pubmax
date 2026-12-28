import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  accessNeedSatisfied,
  assessOpeningSchedule,
  type OpeningAssessment,
  type PlanOpeningSchedule,
} from "@/lib/planRouteEvidence";
import { loadWetherspoonsDirectoryPubs } from "@/lib/wetherspoonsMatch.server";

const NOW = new Date("2026-07-20T12:00:00.000Z").getTime();
const SOURCE = {
  label: "Canonical opening hours",
  url: "https://example.com/opening-hours",
  observedAt: "2026-07-11T12:00:00.000Z",
};

function schedule(ranges: PlanOpeningSchedule["ranges"]): PlanOpeningSchedule {
  return { ranges, source: SOURCE, venueListedOpen: true };
}

describe("opening schedule interval coverage", () => {
  it("does not bridge a gap between separate opening ranges", () => {
    const assessment = assessOpeningSchedule(schedule([
      { weekday: "Monday", startsAt: "17:00", endsAt: "18:00" },
      { weekday: "Monday", startsAt: "18:30", endsAt: "20:00" },
    ]), {
      startsAt: "2026-07-20T16:30:00.000Z",
      endsAt: "2026-07-20T18:00:00.000Z",
    }, NOW);

    expect(assessment.state).toBe("listed_closed");
  });

  it("accepts a visit covered by one continuous range", () => {
    const assessment = assessOpeningSchedule(schedule([
      { weekday: "Monday", startsAt: "17:00", endsAt: "20:00" },
    ]), {
      startsAt: "2026-07-20T16:30:00.000Z",
      endsAt: "2026-07-20T18:00:00.000Z",
    }, NOW);

    expect(assessment.state).toBe("listed_open");
  });

  it("accepts one overnight range across the weekly boundary", () => {
    const assessment = assessOpeningSchedule(schedule([
      { weekday: "Sunday", startsAt: "23:00", endsAt: "02:00" },
    ]), {
      startsAt: "2026-07-19T22:30:00.000Z",
      endsAt: "2026-07-20T00:30:00.000Z",
    }, NOW);

    expect(assessment.state).toBe("listed_open");
  });

  it("keeps London wall-clock coverage across the autumn DST change", () => {
    const openingSchedule = schedule([
      { weekday: "Sunday", startsAt: "00:30", endsAt: "02:30" },
    ]);
    openingSchedule.source = { ...SOURCE, observedAt: "2026-10-20T12:00:00.000Z" };
    const assessment = assessOpeningSchedule(openingSchedule, {
      startsAt: "2026-10-24T23:45:00.000Z",
      endsAt: "2026-10-25T02:15:00.000Z",
    }, new Date("2026-10-25T12:00:00.000Z").getTime());

    expect(assessment.state).toBe("listed_open");
  });

  it("answers unknown, not closed, when the schedule lists no weekly hours", () => {
    const assessment = assessOpeningSchedule(schedule([]), {
      startsAt: "2026-07-20T16:30:00.000Z",
      endsAt: "2026-07-20T18:00:00.000Z",
    }, NOW);

    expect(assessment.state).toBe("unknown");
    expect(assessment.source).toEqual(SOURCE);
  });

  it("still answers closed when the venue status itself says closed", () => {
    const closed = { ...schedule([]), venueListedOpen: false };
    const assessment = assessOpeningSchedule(closed, {
      startsAt: "2026-07-20T16:30:00.000Z",
      endsAt: "2026-07-20T18:00:00.000Z",
    }, NOW);

    expect(assessment.state).toBe("listed_closed");
  });
});

// The reading before the London clock was held: a formatter built for every
// instant and no memory of an instant already read. It stays here as the oracle.
type WeeklyRange = PlanOpeningSchedule["ranges"][number];
const DAY_MS = 86_400_000;

function legacyLondonClock(iso: string): { weekday: string; minute: number; localDay: number } | null {
  if (!Number.isFinite(Date.parse(iso))) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const day = Number(parts.find((part) => part.type === "day")?.value);
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);
  return weekday
    && Number.isInteger(year)
    && Number.isInteger(month)
    && Number.isInteger(day)
    && Number.isFinite(hour)
    && Number.isFinite(minute)
    ? { weekday, minute: hour * 60 + minute, localDay: Date.UTC(year, month - 1, day) / DAY_MS }
    : null;
}

function legacyRangeMinute(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 29 && minute <= 59 ? hour * 60 + minute : null;
}

function legacyRangeOccurrences(ranges: readonly WeeklyRange[], iso: string): Set<string> {
  const clock = legacyLondonClock(iso);
  if (!clock) return new Set();
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const index = weekdays.indexOf(clock.weekday);
  if (index < 0) return new Set();
  const occurrences = new Set<string>();
  for (const offset of [0, -1]) {
    const weekday = weekdays[(index + offset + 7) % 7];
    for (const [rangeIndex, range] of ranges.entries()) {
      if (range.weekday !== weekday) continue;
      const starts = legacyRangeMinute(range.startsAt);
      const ends = legacyRangeMinute(range.endsAt);
      if (starts === null || ends === null) continue;
      const adjustedEnd = ends <= starts ? ends + 24 * 60 : ends;
      const minute = offset === -1 ? clock.minute + 24 * 60 : clock.minute;
      if (minute >= starts && minute < adjustedEnd) occurrences.add(`${rangeIndex}:${clock.localDay + offset}`);
    }
  }
  return occurrences;
}

function legacyAssessOpeningSchedule(
  schedule: PlanOpeningSchedule | null,
  visit: { startsAt: string; endsAt: string } | null,
  now: number,
): OpeningAssessment {
  if (!visit) return { state: "unknown", source: null, warning: null };
  if (!schedule) return { state: "unknown", source: null, warning: "Opening hours are not checked for this visit." };
  const observed = Date.parse(schedule.source.observedAt);
  const ageDays = Number.isFinite(observed) ? (now - observed) / DAY_MS : Number.POSITIVE_INFINITY;
  if (ageDays < 0 || ageDays > 30) {
    return { state: "unknown", source: schedule.source, warning: "The venue's regular opening hours are stale." };
  }
  if (!schedule.venueListedOpen) return { state: "listed_closed", source: schedule.source, warning: null };
  if (schedule.ranges.length === 0) {
    return { state: "unknown", source: schedule.source, warning: "The venue's regular opening hours are not listed." };
  }
  const starts = Date.parse(visit.startsAt);
  const ends = Date.parse(visit.endsAt);
  const startOccurrences = Number.isFinite(starts) && Number.isFinite(ends) && ends > starts
    ? legacyRangeOccurrences(schedule.ranges, visit.startsAt)
    : new Set<string>();
  const endOccurrences = startOccurrences.size > 0
    ? legacyRangeOccurrences(schedule.ranges, new Date(ends - 1).toISOString())
    : new Set<string>();
  if (![...startOccurrences].some((occurrence) => endOccurrences.has(occurrence))) {
    return { state: "listed_closed", source: schedule.source, warning: null };
  }
  return {
    state: "listed_open",
    source: schedule.source,
    warning: "Listed recurring hours cover this visit, but holiday and one-off exceptions may differ; check before relying on it.",
  };
}

// Both clock changes of 2026 and the spring change of 2027, where a wall-clock hour repeats or is skipped.
const CLOCK_CHANGES = ["2026-03-29T01:00:00.000Z", "2026-10-25T01:00:00.000Z", "2027-03-28T01:00:00.000Z"].map(Date.parse);
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const weekdayArb = fc.oneof(
  { weight: 9, arbitrary: fc.constantFrom(...WEEKDAYS) },
  { weight: 1, arbitrary: fc.constantFrom("monday", "Mon", "", "Funday") },
);
const clockTimeArb = (lastHour: number) => fc.oneof(
  { weight: 9, arbitrary: fc.tuple(fc.integer({ min: 0, max: lastHour }), fc.integer({ min: 0, max: 59 }))
    .map(([hour, minute]) => `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`) },
  { weight: 1, arbitrary: fc.constantFrom("24:60", "9:00", "30:00", "", "noon") },
);
// About two ranges a weekday with a boundary at any minute, so a reading that is a few minutes wrong changes the answer.
const rangesArb = fc.array(
  fc.record({ weekday: weekdayArb, startsAt: clockTimeArb(23), endsAt: clockTimeArb(29) }),
  { maxLength: 14 },
);
const instantArb = fc.oneof(
  { weight: 4, arbitrary: fc.tuple(fc.constantFrom(...CLOCK_CHANGES), fc.integer({ min: -4_320, max: 4_320 }))
    .map(([at, minute]) => at + minute * 60_000) },
  { weight: 1, arbitrary: fc.integer({ min: Date.parse("2026-01-01T00:00:00.000Z"), max: Date.parse("2027-12-31T00:00:00.000Z") }) },
);
const malformedIsoArb = fc.oneof(
  instantArb.map((at) => new Date(at).toISOString().replace(/\.\d{3}Z$/, "+01:00")),
  fc.constantFrom("", "not a date", "2026-13-40T25:00:00.000Z"),
);
type VisitPlan = { instant: number; minutes: number } | { startsAt: string; endsAt: string } | null;
// A run draws a few instants and asks about each more than once, so a held reading is used again.
const visitPlanArb: fc.Arbitrary<VisitPlan> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(null) },
  { weight: 1, arbitrary: fc.record({ startsAt: malformedIsoArb, endsAt: malformedIsoArb }) },
  { weight: 8, arbitrary: fc.record({ instant: fc.nat({ max: 2 }), minutes: fc.constantFrom(-60, 0, 1, 50, 50, 50, 125, 600) }) },
);

describe("the held London clock", () => {
  it("assesses generated schedules and visits exactly as the reading it replaced", async () => {
    await fc.assert(fc.property(
      rangesArb,
      fc.oneof({ weight: 9, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
      fc.oneof({ weight: 9, arbitrary: fc.integer({ min: 0, max: 30 }) }, { weight: 1, arbitrary: fc.constantFrom(-1, 31, Number.NaN) }),
      fc.tuple(instantArb, instantArb, instantArb),
      fc.array(visitPlanArb, { minLength: 1, maxLength: 8 }),
      (ranges, venueListedOpen, ageDays, instants, plans) => {
        const openingSchedule: PlanOpeningSchedule = {
          ranges,
          venueListedOpen,
          source: { ...SOURCE, observedAt: Number.isNaN(ageDays) ? "unknown" : new Date(NOW - ageDays * DAY_MS).toISOString() },
        };
        const quiet = { lowNoise: { ranges, source: { ...SOURCE, observedAt: null } } };
        for (const plan of plans) {
          const visit = plan && "instant" in plan
            ? {
                startsAt: new Date(instants[plan.instant]!).toISOString(),
                endsAt: new Date(instants[plan.instant]! + plan.minutes * 60_000).toISOString(),
              }
            : plan;
          expect(assessOpeningSchedule(openingSchedule, visit, NOW))
            .toStrictEqual(legacyAssessOpeningSchedule(openingSchedule, visit, NOW));
          expect(assessOpeningSchedule(null, visit, NOW)).toStrictEqual(legacyAssessOpeningSchedule(null, visit, NOW));
          if (!visit) continue;
          expect(accessNeedSatisfied(quiet, "low-noise", visit.startsAt))
            .toBe(legacyRangeOccurrences(ranges, visit.startsAt).size > 0);
        }
      },
    ), { seed: 20261228, numRuns: 200 });
  });

  it("assesses every listed weekly schedule exactly as the reading it replaced", async () => {
    const schedules = new Map<string, PlanOpeningSchedule>();
    for (const pub of await loadWetherspoonsDirectoryPubs()) {
      const ranges = (pub.regularOpeningTimes ?? []).flatMap((row) =>
        typeof row.day_of_the_week === "string" && typeof row.opening_time === "string" && typeof row.closing_time === "string"
          ? [{ weekday: row.day_of_the_week, startsAt: row.opening_time, endsAt: row.closing_time }]
          : []);
      schedules.set(JSON.stringify(ranges), { ranges, venueListedOpen: true, source: SOURCE });
    }
    expect(schedules.size).toBeGreaterThan(0);
    // The week of the autumn clock change, a fifty-minute stop every thirteen hours: each weekday at changing hours.
    const weekStart = Date.parse("2026-10-21T10:10:00.000Z");
    const now = Date.parse("2026-07-25T12:00:00.000Z");
    for (const openingSchedule of schedules.values()) {
      for (let slot = 0; slot < 13; slot += 1) {
        const startsAt = weekStart + slot * 13 * 3_600_000;
        const visit = { startsAt: new Date(startsAt).toISOString(), endsAt: new Date(startsAt + 50 * 60_000).toISOString() };
        expect(assessOpeningSchedule(openingSchedule, visit, now))
          .toStrictEqual(legacyAssessOpeningSchedule(openingSchedule, visit, now));
      }
    }
  });

  it("reads an instant the same way after it holds more instants than it keeps", () => {
    const openingSchedule = schedule(WEEKDAYS.map((weekday) => ({ weekday, startsAt: "08:00", endsAt: "00:30" })));
    const firstStart = Date.parse("2026-10-24T00:00:00.000Z");
    const visitAt = (minute: number) => {
      const startsAt = firstStart + minute * 60_000;
      return { startsAt: new Date(startsAt).toISOString(), endsAt: new Date(startsAt + 50 * 60_000).toISOString() };
    };
    const states = Array.from({ length: 3_000 }, (_, minute) => assessOpeningSchedule(openingSchedule, visitAt(minute), NOW).state);
    for (let minute = 0; minute < 3_000; minute += 1) {
      // Every instant is read again after the sweep; the old reading checks a spread of them.
      expect(assessOpeningSchedule(openingSchedule, visitAt(minute), NOW).state).toBe(states[minute]);
      if (minute % 20 === 0) expect(states[minute]).toBe(legacyAssessOpeningSchedule(openingSchedule, visitAt(minute), NOW).state);
    }
  });
});
