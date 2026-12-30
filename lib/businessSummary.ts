import { DAY_MS } from "@/lib/dayMs";
import { londonDayKey } from "@/lib/londonHour";
import type { VenueSignal } from "@/lib/venueSignals";

/** The two windows a pub compares: these seven London days and the seven before them. */
const BUSINESS_WINDOW_DAYS = 7;
export const RETURNING_GUESTS_MIN = 5;

export type VenueCountRow = { day: string; signal: VenueSignal; total: number };
type Pair = { current: number; previous: number };

export type BusinessFigureKey = VenueSignal | "wanted" | "planned" | "came" | "visits";
type BusinessFigure = {
  key: BusinessFigureKey;
  total: number;
  /** Null when we were not counting for the whole earlier week. */
  previous: number | null;
};
export type BusinessSummary = {
  /** The first London day we counted anything, or null before the first count. */
  since: string | null;
  figures: BusinessFigure[];
  /** Guests with confirmed visits in both completed Monday-to-Sunday weeks. Null below the reporting threshold. */
  returning: number | null | "unavailable";
  /** Page opens for each day of both weeks. Null for a day before we counted. */
  opens: { day: string; total: number | null }[];
};

/** Move a calendar label in UTC, so British clock changes cannot skip or repeat a date. */
function shiftDay(day: string, offset: number): string {
  return new Date(Date.parse(day) + offset * DAY_MS).toISOString().slice(0, 10);
}

/** Live totals use rolling windows. A scan must not reveal who visited the week before. */
export function businessWindow(now: number) {
  const today = londonDayKey(now);
  const monday = shiftDay(today, -((new Date(today).getUTCDay() + 6) % BUSINESS_WINDOW_DAYS));
  return {
    today,
    current: shiftDay(today, 1 - BUSINESS_WINDOW_DAYS),
    previous: shiftDay(today, 1 - 2 * BUSINESS_WINDOW_DAYS),
    completed: {
      from: shiftDay(monday, -2 * BUSINESS_WINDOW_DAYS),
      middle: shiftDay(monday, -BUSINESS_WINDOW_DAYS),
      until: monday,
    },
  };
}

const SIGNAL_ORDER = ["opened", "directions", "menu", "booking", "shared"] as const satisfies readonly VenueSignal[];

export function summariseBusiness(input: {
  rows: readonly VenueCountRow[];
  since: string | null;
  wanted: Pair;
  planned: Pair;
  came: Pair;
  visits: Pair & { returning?: number | "unavailable" };
  now: number;
}): BusinessSummary {
  const { rows, since, wanted, planned, came, visits, now } = input;
  const window = businessWindow(now);
  const compared = since !== null && since <= window.previous;
  const sum = (signal: VenueSignal, from: string, until: string) => rows
    .filter((row) => row.signal === signal && row.day >= from && row.day <= until)
    .reduce((total, row) => total + row.total, 0);
  const signals = SIGNAL_ORDER.map((key): BusinessFigure => ({
    key,
    total: sum(key, window.current, window.today),
    previous: compared ? sum(key, window.previous, shiftDay(window.current, -1)) : null,
  }));
  return {
    since,
    returning: visits.returning === "unavailable" || (visits.returning !== undefined && visits.returning >= RETURNING_GUESTS_MIN)
      ? visits.returning : null,
    figures: [
      ...signals,
      { key: "wanted", total: wanted.current, previous: wanted.previous },
      { key: "planned", total: planned.current, previous: planned.previous },
      { key: "came", total: came.current, previous: came.previous },
      { key: "visits", total: visits.current, previous: visits.previous },
    ],
    opens: Array.from({ length: 2 * BUSINESS_WINDOW_DAYS }, (_, index) => {
      const day = shiftDay(window.previous, index);
      return { day, total: since === null || day < since ? null : sum("opened", day, day) };
    }),
  };
}
