import { groupNightView, type OutingGroup } from "@/lib/groupNightView";
import { normalizeHandle } from "@/lib/handleNormalize";
import { londonDayKey } from "@/lib/londonHour";
import { londonWeekOfDay } from "@/lib/londonWeek";
import type { PlanDTO, PlanStopDTO } from "@/lib/plan";
import { londonDateTimeInputToIso } from "@/lib/planIntake";
import { isPlannablePubId } from "@/lib/repeatNight";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type PastNight = {
  plan: Pick<PlanDTO, "id" | "status" | "startTime">;
  stops: readonly Pick<PlanStopDTO, "venueId" | "position">[];
};

/** The caller supplies the current public planner options, never names saved with the old night. */
export function repeatGroupPlan(old: PastNight, londonStart: string, now: Date, available: ReadonlyMap<string, string>) {
  const startTime = londonDateTimeInputToIso(londonStart, now);
  if (!startTime || !old.stops.length || old.plan.status !== "completed" || Date.parse(startTime) <= Date.parse(old.plan.startTime)) {
    return { kind: "unavailable" } as const;
  }
  const positions: number[] = [];
  const stops = [...old.stops].sort((a, b) => a.position - b.position).flatMap(({ venueId, position }) => {
    const venueName = available.get(venueId)?.trim();
    if (!venueName || !isPlannablePubId(venueId) || isVerifiedClosedVenue(venueId)) {
      positions.push(position);
      return [];
    }
    return [{ venueId, venueName }];
  });
  return positions.length ? { kind: "replace", positions } as const : { kind: "draft", startTime, stops } as const;
}

type Ballot =
  | { kind: "open"; groupId: string; host: string; invitees: string[]; options: string[]; votes: ReadonlyMap<string, number> }
  | { kind: "confirmed"; groupId: string; startTime: string; reconfirm: string[] };

export function timeBallot(group: OutingGroup, host: string, selected: readonly string[], starts: readonly string[], now: Date): Ballot | null {
  const roster = groupNightView(group, host, selected);
  const options = starts.map((start) => londonDateTimeInputToIso(start, now)).filter((t): t is string => !!t);
  if (!roster || options.length < 2 || options.length !== starts.length || new Set(options).size !== options.length) return null;
  return { kind: "open", ...roster, host: normalizeHandle(host), options, votes: new Map() };
}

export function chooseTime(poll: Ballot, group: OutingGroup, actor: string, index: number, now: Date, confirm = false): Ballot {
  if (poll.kind !== "open" || group.id !== poll.groupId) return poll;
  const roster = groupNightView(group, poll.host, poll.invitees);
  const startTime = poll.options[index];
  const member = normalizeHandle(actor);
  if (!roster || !startTime || Date.parse(startTime) <= now.getTime()) return poll;
  if (confirm) return member === poll.host
    ? { kind: "confirmed", groupId: group.id, startTime, reconfirm: roster.invitees }
    : poll;
  if (!roster.invitees.includes(member)) return poll;
  const votes = new Map([...poll.votes].filter(([handle]) => roster.invitees.includes(handle)));
  return { ...poll, ...roster, votes: votes.set(member, index) };
}

type VerifiedNight = {
  id: string; groupId: string; startedAt: number;
  accepted: boolean; committed: boolean; completed: boolean; consented: boolean;
};

function finished(night: VerifiedNight) {
  return night.accepted && night.committed && night.completed && Number.isFinite(new Date(night.startedAt).getTime());
}

type StampCandidate = VerifiedNight & { arrival: Pick<PlanStopDTO, "venueId" | "venueName"> | null };

export function groupPassport(nights: readonly StampCandidate[], groupId: string) {
  const dates = new Set<string>();
  return nights.filter((night): night is StampCandidate & { arrival: NonNullable<StampCandidate["arrival"]> } =>
    !!groupId && night.groupId === groupId && !!night.id && night.consented && finished(night) &&
    !!night.arrival?.venueId && !!night.arrival.venueName.trim()
  ).sort((a, b) => b.startedAt - a.startedAt).filter(night => {
    const day = londonDayKey(night.startedAt);
    if (dates.has(day)) return false;
    dates.add(day);
    return true;
  });
}

function verifiedDates(nights: readonly VerifiedNight[]) {
  const groups = new Map<string, Set<string>>();
  const seen = new Map<string, string>();
  for (const night of nights) {
    if (!night.consented) continue;
    if (!night.groupId || !night.id) return null;
    if (seen.has(night.id) && seen.get(night.id) !== night.groupId) return null;
    seen.set(night.id, night.groupId);
    const dates = groups.get(night.groupId) ?? new Set<string>();
    groups.set(night.groupId, dates);
    if (!finished(night)) continue;
    dates.add(londonDayKey(night.startedAt));
  }
  return groups;
}

function adjacentWeeks(dates: Set<string>) {
  const weeks = new Set([...dates].map(day => londonWeekOfDay(day)));
  return [...weeks].filter(week => weeks.has(week - 1)).length;
}

/** Count consecutive pairs once per explicitly reused group and London week. No daily visitor identifiers. */
export function repeatedGroupWeeks(nights: readonly VerifiedNight[]): number | null {
  const groups = verifiedDates(nights);
  if (!groups?.size) return null;
  return [...groups.values()].reduce((pairs, dates) => pairs + adjacentWeeks(dates), 0);
}

/** A second meeting on the same London date is still one night. */
export function groupNightTotals(nights: readonly VerifiedNight[], groupId: string) {
  const dates = verifiedDates(nights)?.get(groupId);
  return dates ? { dates: dates.size, consecutive: adjacentWeeks(dates) } : null;
}
