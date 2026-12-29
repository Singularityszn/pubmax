import { priceConfidence, type PriceConfidenceState } from "@/lib/priceConfidence";
import type { PlanAccessibilityNeed } from "@/lib/planIntake";
import { hoursOnDay, type DatedHours } from "@/lib/wetherspoonsHours";
import { DAY_MS } from "@/lib/dayMs";

const LONDON_TIME_ZONE = "Europe/London";
export const OPENING_EVIDENCE_FRESH_DAYS = 30;

export function openingHoursAreFresh(observedAt: string | null | undefined, now: number): boolean {
  const age = observedAt ? now - Date.parse(observedAt) : NaN;
  return age >= 0 && age <= OPENING_EVIDENCE_FRESH_DAYS * DAY_MS;
}

export type EvidenceSource = {
  label: string;
  url: string;
  observedAt: string;
};

export type AccessEvidenceSource = Omit<EvidenceSource, "observedAt"> & {
  /** The current seed records only a capture month, so no exact day is invented. */
  observedAt: string | null;
};

type PriceEvidenceSource = Omit<EvidenceSource, "observedAt"> & { observedAt: string | null };

export type PlanPriceEvidence = {
  pence: number | null;
  source: PriceEvidenceSource | null;
  confidenceState: PriceConfidenceState | "unknown";
};

type ConfirmedFact = { confirmed: true; source: AccessEvidenceSource };
type WeeklyTimeRange = {
  weekday: string;
  startsAt: string;
  endsAt: string;
};

export type PlanAccessEvidence = {
  stepFree?: ConfirmedFact;
  accessibleToilet?: ConfirmedFact;
  /** Seating is deliberately distinct from seated table service. */
  seating?: ConfirmedFact;
  /** Quiet evidence must contain machine-readable weekly time ranges. */
  lowNoise?: { ranges: WeeklyTimeRange[]; source: AccessEvidenceSource };
};

type WeeklyOpeningRange = WeeklyTimeRange;
export type PlanOpeningSchedule = {
  ranges: WeeklyOpeningRange[];
  datedHours?: DatedHours;
  source: EvidenceSource;
  venueListedOpen: boolean;
};

export type OpeningAssessment = {
  state: "listed_open" | "listed_closed" | "unknown";
  source: EvidenceSource | null;
  warning: string | null;
};

function validIso(value: string): number | null {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function validPence(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function buildPriceEvidence(input: {
  pence: unknown;
  label: unknown;
  url: unknown;
  observedAt: unknown;
  now: number;
}): PlanPriceEvidence {
  if (
    !validPence(input.pence)
    || typeof input.label !== "string"
    || !input.label.trim()
    || typeof input.url !== "string"
    || !/^https?:\/\//.test(input.url)
  ) return { pence: null, source: null, confidenceState: "unknown" };
  const observed = typeof input.observedAt === "string" ? validIso(input.observedAt) : null;
  const observedAt = observed !== null && observed <= input.now ? new Date(observed).toISOString() : null;
  const confidenceState = priceConfidence(
    { priceObservedAt: observedAt === null ? null : Date.parse(observedAt) },
    input.now,
  ).state;
  return {
    pence: input.pence,
    source: { label: input.label.trim(), url: input.url, observedAt },
    confidenceState,
  };
}

/** An explicit ceiling can use any attributable canonical price, whatever its date. */
export function priceEvidenceUsableForCeiling(evidence: PlanPriceEvidence): boolean {
  return validPence(evidence.pence) && evidence.source !== null;
}

export function fitsPintCeiling(price: PlanPriceEvidence | undefined, limitGbp: number | null): boolean {
  return limitGbp === null || (price != null && priceEvidenceUsableForCeiling(price) && price.pence! <= Math.round(limitGbp * 100));
}

// A route search reads the London clock twice for every stop of every route it tries. Building the formatter was most of that work.
const LONDON_CLOCK_FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: LONDON_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "long",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function londonClock(iso: string): { weekday: string; minute: number; localDay: number } | null {
  if (validIso(iso) === null) return null;
  const parts = LONDON_CLOCK_FORMAT.formatToParts(new Date(iso));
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

function rangeMinute(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 29 && minute <= 59 ? hour * 60 + minute : null;
}

function containingRangeOccurrences(
  ranges: readonly WeeklyTimeRange[],
  iso: string,
  datedHours?: DatedHours,
): Set<string> | null {
  const clock = londonClock(iso);
  if (!clock) return new Set();
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const index = weekdays.indexOf(clock.weekday);
  if (index < 0) return new Set();
  const occurrences = new Set<string>();
  let unknown = false;
  for (const offset of [0, -1]) {
    const weekday = weekdays[(index + offset + 7) % 7]!;
    const sessions = hoursOnDay(ranges, datedHours, clock.localDay + offset, weekday);
    if (sessions === null) {
      if (offset === 0) unknown = true;
      continue;
    }
    for (const [rangeIndex, range] of sessions.entries()) {
      const starts = rangeMinute(range.startsAt);
      const ends = rangeMinute(range.endsAt);
      if (starts === null || ends === null) continue;
      const adjustedEnd = ends <= starts ? ends + 24 * 60 : ends;
      const minute = offset === -1 ? clock.minute + 24 * 60 : clock.minute;
      if (minute >= starts && minute < adjustedEnd) {
        occurrences.add(`${rangeIndex}:${clock.localDay + offset}`);
      }
    }
  }
  return unknown && !occurrences.size ? null : occurrences;
}

function rangeContains(ranges: readonly WeeklyTimeRange[], iso: string): boolean {
  return Boolean(containingRangeOccurrences(ranges, iso)?.size);
}

export function accessNeedSatisfied(
  evidence: PlanAccessEvidence,
  need: PlanAccessibilityNeed,
  visitStartsAt: string | null,
): boolean {
  switch (need) {
    case "step-free": return evidence.stepFree?.confirmed === true;
    case "accessible-toilet": return evidence.accessibleToilet?.confirmed === true;
    case "seating": return evidence.seating?.confirmed === true;
    case "low-noise":
      return visitStartsAt !== null
        && Boolean(evidence.lowNoise?.source)
        && rangeContains(evidence.lowNoise?.ranges ?? [], visitStartsAt);
  }
}

function intervalIsListedOpen(schedule: PlanOpeningSchedule, startsAt: string, endsAt: string): boolean | null {
  const startTimestamp = validIso(startsAt);
  const endTimestamp = validIso(endsAt);
  if (startTimestamp === null || endTimestamp === null || endTimestamp <= startTimestamp) return false;
  const startOccurrences = containingRangeOccurrences(schedule.ranges, startsAt, schedule.datedHours);
  if (startOccurrences === null) return null;
  if (!startOccurrences.size) return false;
  const endOccurrences = containingRangeOccurrences(
    schedule.ranges,
    new Date(endTimestamp - 1).toISOString(),
    schedule.datedHours,
  );
  if (endOccurrences === null) return null;
  return [...startOccurrences].some((occurrence) => endOccurrences.has(occurrence));
}

/**
 * Whether a pub's listed hours can stand behind a stop at a set time: listed
 * open, named to a linked source, and read within OPENING_EVIDENCE_FRESH_DAYS.
 * A route with a time window takes only these pubs.
 */
export function hasCurrentAttributableOpeningSchedule(
  schedule: Pick<PlanOpeningSchedule, "venueListedOpen" | "source"> | null | undefined,
  now: number,
): boolean {
  if (!schedule || schedule.venueListedOpen !== true) return false;
  const { source } = schedule;
  if (
    !source
    || typeof source.label !== "string"
    || !source.label.trim()
    || typeof source.url !== "string"
    || !/^https?:\/\//.test(source.url)
    || typeof source.observedAt !== "string"
  ) return false;
  return openingHoursAreFresh(source.observedAt, now);
}

export function assessOpeningSchedule(
  schedule: PlanOpeningSchedule | null,
  visit: { startsAt: string; endsAt: string } | null,
  now: number,
): OpeningAssessment {
  if (!visit) return { state: "unknown", source: null, warning: null };
  if (!schedule) return { state: "unknown", source: null, warning: "Opening hours are not checked for this visit." };
  const observed = validIso(schedule.source.observedAt);
  const ageDays = observed === null ? Number.POSITIVE_INFINITY : (now - observed) / DAY_MS;
  if (ageDays < 0 || ageDays > OPENING_EVIDENCE_FRESH_DAYS) {
    return { state: "unknown", source: schedule.source, warning: "The venue's regular opening hours are stale." };
  }
  if (!schedule.venueListedOpen) return { state: "listed_closed", source: schedule.source, warning: null };
  // A schedule with no weekly rows lists no hours at all, which is not evidence
  // of a closure: answer unknown, the way lib/openNow.ts reads the same row.
  if (schedule.ranges.length === 0) {
    return { state: "unknown", source: schedule.source, warning: "The venue's regular opening hours are not listed." };
  }
  const open = intervalIsListedOpen(schedule, visit.startsAt, visit.endsAt);
  if (open === null) {
    return { state: "unknown", source: schedule.source, warning: "Opening hours are not checked for this visit." };
  }
  if (!open) {
    return { state: "listed_closed", source: schedule.source, warning: null };
  }
  return {
    state: "listed_open",
    source: schedule.source,
    warning: schedule.datedHours
      ? "Listed hours cover this visit. Check with the pub before you go."
      : "Listed recurring hours cover this visit, but holiday and one-off exceptions may differ; check before relying on it.",
  };
}
