// Who is coming to a pub tonight, as far as a Plan can honestly say. PURE.
//
// A Plan stores when the night starts and the order of its stops. It stores no
// time for each stop. So a pub that is not the first stop learns the start and
// that it comes later, never an invented arrival time.
//
// The pub learns a head count and a rough time. It never learns who: no name,
// no handle, no Plan id, no link and no other stop.
//
// Two pubs must not be able to tell that they are on the same Plan. An exact
// start and a stop number would be the same on every stop's list, so one
// operator with two pubs could follow a group's route. The time is rounded down
// to the quarter hour, the place in the order is only "first" or "later", and a
// Plan of one person is not listed.

import { londonDayKey } from "@/lib/londonHour";
import { londonClockInstant } from "@/lib/londonWallTime";
import { londonServiceDayRollover } from "@/lib/tonightListingCache";
import { londonServiceDayBounds } from "@/lib/whatsOn";

export type PlanTonight = {
  people: number;
  /** When the night starts at its first stop, rounded down to the quarter hour. */
  startsAbout: string;
  /** True when this pub is the first stop. A later stop never learns its number. */
  first: boolean;
};

const QUARTER_HOUR_MS = 15 * 60_000;
/** A Plan of one person is one person's evening, so the pub is not told of it. */
const FEWEST_PEOPLE = 2;

export type TonightRead = { plans: PlanTonight[] };

/** One stop at this pub, as the store read it. */
export type TonightStopRow = { position: unknown; startTime: unknown; people: unknown };

/** The London day a pub is serving, 4am to 4am. Before 4am it is still last night. */
export function londonServiceDay(now: number): { day: string; start: string; end: string } {
  const start = londonServiceDayRollover(now);
  return { day: londonDayKey(start), start: new Date(start).toISOString(), end: londonServiceDayBounds(now).end };
}

/** A London day and clock time inside the day the pub is serving. 1am belongs to the night before. */
export function isTonight(date: string, time: string, now: number): boolean {
  const at = londonClockInstant(date, time);
  const { start, end } = londonServiceDay(now);
  return at !== null && at >= Date.parse(start) && at < Date.parse(end);
}

/** Soonest first. A row with no usable time, place or people is left out. The order comes only from what the pub is told. */
export function plansTonight(rows: readonly TonightStopRow[], now: number): PlanTonight[] {
  const { start, end } = londonServiceDay(now);
  return rows
    .flatMap(({ position, startTime, people }): PlanTonight[] => {
      const startsAt = typeof startTime === "string" && Number.isFinite(Date.parse(startTime))
        ? new Date(startTime).toISOString() : null;
      if (!startsAt || startsAt < start || startsAt >= end) return [];
      if (typeof position !== "number" || !Number.isInteger(position) || position < 0) return [];
      if (typeof people !== "number" || !Number.isInteger(people) || people < FEWEST_PEOPLE) return [];
      const quarter = Math.floor(Date.parse(startsAt) / QUARTER_HOUR_MS) * QUARTER_HOUR_MS;
      return [{ people, startsAbout: new Date(quarter).toISOString(), first: position === 0 }];
    })
    .sort((left, right) => left.startsAbout.localeCompare(right.startsAbout)
      || Number(right.first) - Number(left.first) || right.people - left.people);
}
