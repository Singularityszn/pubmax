import { evaluateOpenState, type WeeklyOpeningHours } from "@/lib/busyness";
import { londonDateTimeInputFromIso, londonDateTimeInputToIso } from "@/lib/planIntake";
import type { PublicVibesDate } from "@/lib/publicVibesDates.server";
import type { PlanDraftStop } from "@/lib/startPlanDraft";

export type NearbyPub = PlanDraftStop & { walkMinutes: number; openingHours?: WeeklyOpeningHours };
const MINUTE = 60_000;
const VISIT = 30 * MINUTE;

export function meetingDeadlines(start: string, pubs: readonly NearbyPub[]) {
  return pubs.map(pub => ({ startsAt: new Date(Date.parse(start) - pub.walkMinutes * MINUTE - VISIT).toISOString() }));
}

export function visitHours(at: number, openingHours?: WeeklyOpeningHours) {
  const hours = [at, at + VISIT - 1].map(ms => evaluateOpenState({ now: new Date(ms), openingHours }));
  return hours.includes(false) ? false : hours.includes("unknown") ? "unknown" : true;
}

function meeting(pub: NearbyPub, at: number, now: number) {
  if (at <= now) return null;
  const time = londonDateTimeInputFromIso(new Date(at).toISOString());
  if (!time || Date.parse(londonDateTimeInputToIso(time) ?? "") !== at) return null;
  const hours = visitHours(at, pub.openingHours);
  if (hours === false) return null;
  return { id: pub.id, name: pub.name, walkMinutes: pub.walkMinutes, time, at, unknown: hours === "unknown" };
}

function firstAvailable(pubs: readonly NearbyPub[], arrival: (walk: number) => number, now: number) {
  const options = pubs.map(pub => meeting(pub, arrival(pub.walkMinutes * MINUTE), now)).filter(option => option !== null);
  return options.find(option => !option.unknown) ?? options[0] ?? null;
}

export function meetingOptions(event: Pick<PublicVibesDate, "startsAt" | "endsAt">, pubs: readonly NearbyPub[],
  now: number, delay: number, meetFirst = false) {
  const start = Date.parse(event.startsAt);
  const finish = Date.parse(event.endsAt ?? "");
  const before = firstAvailable(pubs, walk => start - walk - VISIT, now);
  const later = meetFirst ? pubs.filter(pub => pub.id !== before?.id) : pubs;
  return {
    before,
    after: finish > start ? firstAvailable(later, walk => finish + delay * MINUTE + walk, now) : null,
  };
}
