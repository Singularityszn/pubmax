import type { CrewAttendanceState } from "@/lib/crewAttendance";
import type { CrewPresenceStatus } from "@/lib/crew";
import { RSVP_PLAN_CEILING } from "@/lib/planInvite";
import type { SocialCrewRole } from "@/lib/socialCrew";
import { canManageCrew } from "@/lib/socialCrewsUi";

type Problem = Extract<CrewPresenceStatus, "running_late"> | "lost";
type Offer = { id: number; expiresAt: number };
type Seat = { code: string; arrived: number | null };
type Party = { id: string; size: number } & (
  | { status: "pending"; standby: boolean }
  | { status: "waiting" }
  | { status: "offered"; offer: Offer }
  | { status: "confirmed"; seats: Seat[]; problem?: Problem | Extract<CrewAttendanceState, "absent"> }
  | { status: "expired" | "cancelled" | "declined" }
);

export type Registration = {
  type: "register";
  size: number;
  standby?: boolean;
  answers?: Record<string, boolean>;
};

export type NightAction =
  | Registration
  | { type: "cohost" | "staff"; id: string; enabled: boolean }
  | { type: "approve" | "reject"; id: string }
  | { type: "absent" | "release"; id: string }
  | { type: "accept" | "decline"; offerId: number }
  | { type: "report"; problem: Problem }
  | { type: "withdraw" }
  | { type: "cancel" };

export type Roster = {
  roles: ReadonlyMap<string, SocialCrewRole>;
  crewIds: ReadonlySet<string>;
  staff: readonly string[];
  parties: Party[];
  occupiedElsewhere: number;
  capacity: number;
  partyLimit: number;
  questions: readonly { id: string; required: boolean }[];
  offerMs: number;
  closesAt: number;
  sequence: number;
  cancelled: boolean;
};

export function totals(state: Roster) {
  let confirmed = state.occupiedElsewhere;
  let offered = 0;
  let arrived = 0;
  for (const party of state.parties) {
    if (party.status === "confirmed") {
      confirmed += party.size;
      arrived += party.seats.filter((seat) => seat.arrived !== null).length;
    }
    if (party.status === "offered") offered += party.size;
  }
  if (state.cancelled) return { confirmed: 0, offered: 0, arrived, remaining: 0 };
  return { confirmed, offered, arrived, remaining: Math.max(0, state.capacity - confirmed - offered) };
}

export function refreshOffers(state: Roster, now: number): Roster {
  if (state.cancelled) return state;
  let next = state;
  for (const p of state.parties) {
    if (p.status === "offered" && p.offer.expiresAt <= now) {
      next = replace(next, { id: p.id, size: p.size, status: "expired" });
    }
  }
  if (now >= state.closesAt) return next;
  let { remaining } = totals(next);
  for (const p of next.parties) {
    if (p.status !== "waiting" || p.size > remaining) continue;
    remaining -= p.size;
    const offer = { id: next.sequence + 1, expiresAt: Math.min(now + state.offerMs, state.closesAt) };
    next = replace({ ...next, sequence: offer.id }, { ...p, status: "offered", offer });
  }
  return next;
}

function replace(state: Roster, party: Party): Roster {
  return { ...state, parties: state.parties.map((p) => p.id === party.id ? party : p) };
}

function validParty(state: Roster, { size, answers = {} }: Registration) {
  return Number.isSafeInteger(size) && size > 0 && size <= state.partyLimit
    && !!answers && typeof answers === "object" && !Array.isArray(answers)
    && state.questions.every((q) => !q.required || Object.hasOwn(answers, q.id))
    && Object.keys(answers).every((key) => typeof answers[key] === "boolean" && state.questions.some((q) => q.id === key));
}

export function transitionRoster(
  state: Roster, actor: string, action: NightAction | { type: "scan"; code: string }, now: number, codes: string[],
) {
  const role = state.roles.get(actor);
  const host = role !== undefined && canManageCrew(role);
  const refuse = (result: string) => ({ state, result });
  const update = (party: Party) => ({ state: replace(state, party), result: party.status });
  const confirm = ({ id, size }: Party) => update({
    id, size, status: "confirmed", seats: codes.slice(0, size).map((code) => ({ code, arrived: null })),
  });
  if (!actor.trim()) return refuse("denied");
  if (state.cancelled) return refuse("cancelled");
  if (now >= state.closesAt) return refuse("closed");
  const id = action.type === "approve" || action.type === "reject" || action.type === "absent"
    || action.type === "release" || action.type === "cohost" || action.type === "staff" ? action.id : actor;
  const party = state.parties.find((p) => p.id === id);
  const { remaining, confirmed, offered } = totals(state);
  function manage(action: Extract<NightAction, { type: "staff" | "cohost" }> | { type: "cancel" }) {
    switch (action.type) {
      case "cohost": {
        if (role !== "owner" || party?.status !== "confirmed" || state.roles.get(id) === "owner") return refuse("denied");
        const roles = new Map(state.roles);
        if (action.enabled) roles.set(id, "cohost");
        else if (state.crewIds.has(id)) roles.set(id, "member");
        else roles.delete(id);
        return { state: { ...state, roles }, result: "updated" };
      }
      case "staff": {
        if (role !== "owner" || !id.trim()) return refuse("denied");
        const staff = state.staff.filter((item) => item !== id);
        if (action.enabled) staff.push(id);
        return { state: { ...state, staff }, result: "updated" };
      }
      case "cancel":
        if (role !== "owner") return refuse("denied");
        return { state: { ...state, cancelled: true }, result: "cancelled" };
    }
  }
  function submit(action: Registration) {
    if (role || !validParty(state, action)) return refuse("invalid");
    const { size, standby = false } = action;
    if (typeof standby !== "boolean") return refuse("invalid");
    if (party?.status === "pending" && party.size === size && party.standby === standby) return refuse("unchanged");
    if (!party && state.parties.length >= RSVP_PLAN_CEILING) return refuse("closed");
    if (party && party.status !== "pending" && party.status !== "confirmed") return refuse("closed");
    if (party?.status === "confirmed") {
      if (party.seats.some((s) => s.arrived !== null) || party.problem === "absent") return refuse("closed");
      if (size === party.size) return refuse("unchanged");
      if (size < party.size) return update({ ...party, size, seats: party.seats.slice(0, size) });
    }
    if (size > remaining + (party?.status === "confirmed" ? party.size : 0) && !standby) return refuse("full");
    const pending = { id, size, standby, status: "pending" } as const;
    const others = state.parties.filter((p) => p.id !== id);
    return { state: { ...state, parties: [...others, pending] }, result: pending.status };
  }

  function decide(action: { type: "approve" | "reject" } | { type: "accept" | "decline"; offerId: number }) {
    switch (action.type) {
      case "approve":
      case "reject":
        if (!host) return refuse("denied");
        if (party?.status !== "pending") return refuse("stale");
        if (action.type === "reject") return update({ id, size: party.size, status: "declined" });
        if (party.size <= remaining) return confirm(party);
        if (!party.standby) return refuse("full");
        return update({ id, size: party.size, status: "waiting" });
      case "accept":
      case "decline":
        if (party?.status !== "offered" || party.offer.id !== action.offerId || now >= party.offer.expiresAt) return refuse("stale");
        if (action.type === "accept" && confirmed + offered > state.capacity) return refuse("full");
        return action.type === "accept" ? confirm(party) : update({ id, size: party.size, status: "declined" });
    }
  }
  function recover(action: { type: "report"; problem: Problem } | { type: "absent" | "release" | "withdraw" }) {
    switch (action.type) {
      case "report":
        if (party?.status !== "confirmed" || party.problem === "absent" || party.seats.some((s) => s.arrived !== null)) return refuse("denied");
        return update({ ...party, problem: action.problem });
      case "absent":
        if (!host || state.roles.has(id)) return refuse("denied");
        if (party?.status !== "confirmed" || party.problem === "absent" || party.seats.some((s) => s.arrived !== null)) return refuse("unchanged");
        return update({ ...party, problem: "absent" });
      case "release":
      case "withdraw":
        if (state.roles.has(id) || (action.type === "release" && !host)) return refuse("denied");
        if (!party || party.status === "cancelled" || party.status === "declined" || party.status === "expired") return refuse("unchanged");
        if (party.status === "confirmed" && party.seats.some((s) => s.arrived !== null)) return refuse("denied");
        return update({ id, size: party.size, status: "cancelled" });
    }
  }
  switch (action.type) {
    case "cohost":
    case "staff":
    case "cancel":
      return manage(action);
    case "register":
      return submit(action);
    case "approve":
    case "reject":
    case "accept":
    case "decline":
      return decide(action);
    case "report":
    case "withdraw":
    case "release":
    case "absent":
      return recover(action);
    case "scan": {
      if (!host && !state.staff.includes(actor)) return refuse("denied");
      for (const target of state.parties) {
        if (target.status !== "confirmed") continue;
        const seat = target.seats.find((item) => item.code === action.code);
        if (!seat) continue;
        if (seat.arrived !== null) return { ...refuse("used"), at: seat.arrived };
        const seats = target.seats.map((s) => s === seat ? { ...s, arrived: now } : s);
        return { state: replace(state, { id: target.id, size: target.size, status: "confirmed", seats }), result: "attended", at: now };
      }
      return refuse("invalid");
    }
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}
