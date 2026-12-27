import { normalizeHandle } from "@/lib/handleNormalize";
import { londonDayKey } from "@/lib/londonHour";
import { londonWeekOfDay } from "@/lib/londonWeek";
import { isGroupMember } from "@/lib/messageGroupThread";
import type { ConversationMembership } from "@/lib/messages";
import type { PlanDTO, PlanStopDTO } from "@/lib/plan";
import { londonDateTimeInputToIso } from "@/lib/planIntake";
import { isPlannablePubId } from "@/lib/repeatNight";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type Group = ConversationMembership & { id: string };

/** Use the thread's live membership again at send time. A Plan reply never adds anyone to the thread. */
export function groupNightView(group: Group, viewer: string, selected: readonly string[]) {
  const host = normalizeHandle(viewer);
  if (group.kind !== "group" || !group.id || !host || !isGroupMember(group.handles, host)) return null;
  const invitees = [...new Set(selected.map(normalizeHandle))].filter(
    (member) => member && member !== host && isGroupMember(group.handles, member),
  );
  return { groupId: group.id, invitees };
}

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

export function timeBallot(group: Group, host: string, selected: readonly string[], starts: readonly string[], now: Date): Ballot | null {
  const roster = groupNightView(group, host, selected);
  const options = starts.map((start) => londonDateTimeInputToIso(start, now)).filter((t): t is string => !!t);
  if (!roster || options.length < 2 || options.length !== starts.length || new Set(options).size !== options.length) return null;
  return { kind: "open", ...roster, host: normalizeHandle(host), options, votes: new Map() };
}

export function chooseTime(poll: Ballot, group: Group, actor: string, index: number, now: Date, confirm = false): Ballot {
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

/** Count consecutive pairs once per explicitly reused group and London week. No daily visitor identifiers. */
export function repeatedGroupWeeks(nights: readonly VerifiedNight[]): number {
  const groups = new Map<string, Set<number>>();
  const seen = new Set<string>();
  for (const night of nights) {
    if (!night.consented || !night.accepted || !night.committed || !night.completed) continue;
    if (!night.groupId || !night.id || seen.has(night.id) || !Number.isFinite(new Date(night.startedAt).getTime())) continue;
    seen.add(night.id);
    const weeks = groups.get(night.groupId) ?? new Set<number>();
    weeks.add(londonWeekOfDay(londonDayKey(night.startedAt)));
    groups.set(night.groupId, weeks);
  }
  let pairs = 0;
  for (const weeks of groups.values()) for (const week of weeks) if (weeks.has(week - 1)) pairs++;
  return pairs;
}
