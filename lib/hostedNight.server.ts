import "server-only";
import { randomUUID } from "node:crypto";
import { localRegistrations } from "@/lib/hostedRegistrations.server";
import type { SocialCrewPublicPreviewDTO } from "@/lib/socialCrew";
import type { CrewAttendanceDTO } from "@/lib/crewAttendance";
import { refreshOffers, totals, transitionRoster, type NightAction, type Roster } from "@/lib/hostedRoster";
import { parseCrawlAdmissionSettings, type SocialCrewPageDTO } from "@/lib/socialCrew";
import { canManageCrew } from "@/lib/socialCrewsUi";

type Crew = Pick<SocialCrewPageDTO, "crewId" | "startsAt" | "phase" | "visibility" | "owner" | "occupiedPlaces" | "members" | "admission">;
type Options = Pick<Roster, "questions" | "partyLimit" | "offerMs"> & {
  door: Pick<CrewAttendanceDTO, "opensAt" | "closesAt">;
  clock: () => number;
};

// The caller resolves the account and supplies its opaque ID for this date.
export function createHostedNight(crew: Crew, options: Options, venue?: { seats(): number; cancel(): void }) {
  crew = { ...crew };
  const settings = parseCrawlAdmissionSettings(crew.admission);
  const { partyLimit, offerMs, clock, door } = options;
  const questions = options.questions.map(({ id, required }) => ({ id, required }));
  let opensAt = Date.parse(door.opensAt);
  let closesAt = Date.parse(door.closesAt);
  let start = Date.parse(crew.startsAt);
  const roles = new Map(crew.members.map((m) => [m.memberId, m.role]));
  const owner = crew.owner.memberId;
  const occupied = crew.occupiedPlaces;
  if (!settings || !settings.acceptsRequests || crew.phase === "ended" || !crew.crewId.trim()
    || !crew.owner.handle.trim() || !owner.trim() || roles.get(owner) !== "owner"
    || roles.size !== crew.members.length || crew.members.filter((m) => m.role === "owner").length !== 1
    || occupied === undefined || !Number.isSafeInteger(occupied) || occupied < roles.size || occupied > settings.capacity
    || !(opensAt <= start && start < closesAt) || !Number.isSafeInteger(offerMs) || offerMs <= 0
    || !Number.isInteger(partyLimit) || partyLimit < 1 || partyLimit > settings.capacity
    || questions.some((q) => !q.id.trim()) || new Set(questions.map((q) => q.id)).size !== questions.length) {
    throw new Error("Incomplete hosted night");
  }

  const eventCapacity = settings.capacity;
  let state: Roster = {
    roles, crewIds: new Set(roles.keys()), staff: [], capacity: eventCapacity, occupiedElsewhere: occupied - roles.size,
    parties: crew.members.map(({ memberId }) => ({
      id: memberId, status: "confirmed", size: 1, seats: [{ code: randomUUID(), arrived: null }],
    })),
    questions, partyLimit, offerMs, closesAt, sequence: 0, cancelled: false,
  };
  const issued = new Set<string>();
  function refresh() {
    const now = clock();
    if (!Number.isSafeInteger(now)) throw new Error("Invalid time");
    if (venue) {
      const seats = venue.seats();
      const capacity = Number.isSafeInteger(seats) && seats > 0 ? Math.min(eventCapacity, seats) : 0;
      if (capacity !== state.capacity) state = { ...state, capacity };
    }
    state = refreshOffers(state, now);
    return now;
  }

  function act(actor: string, action: NightAction) {
    const now = refresh();
    if (action.type === "absent" && now < opensAt) return "closed";
    const codes = action.type === "approve" || action.type === "accept"
      ? Array.from({ length: partyLimit }, () => randomUUID()) : [];
    const next = transitionRoster(state, actor, action, now, codes);
    if (!state.cancelled && next.state.cancelled) venue?.cancel();
    state = refreshOffers(next.state, now);
    return next.result;
  }

  function host(actor: string) {
    refresh();
    const role = state.roles.get(actor);
    if (!role || !canManageCrew(role)) return null;
    const parties = state.parties.map((p) => ({
      id: p.id, size: p.size, status: state.cancelled ? "cancelled" : p.status,
      problem: p.status === "confirmed" ? p.problem : undefined,
      arrived: p.status === "confirmed" ? p.seats.filter((seat) => seat.arrived !== null).length : 0,
      leadArrived: p.status === "confirmed" && p.seats[0]?.arrived != null,
      expiresAt: p.status === "offered" ? p.offer.expiresAt : undefined,
      standby: p.status === "pending" && p.standby,
    }));
    return { parties, totals: totals(state), cancelled: state.cancelled };
  }

  function guest(actor: string) {
    const now = refresh();
    const p = state.parties.find((item) => item.id === actor);
    if (!p) return null;
    const hostParty = state.parties.find((item) => item.id === owner);
    const hostLate = hostParty?.status === "confirmed" && hostParty.problem === "running_late";
    const confirmed = !state.cancelled && p.status === "confirmed" && now < closesAt && totals(state).confirmed <= state.capacity;
    const codes = confirmed ? p.seats.map((s) => s.code) : [];
    for (const code of codes) issued.add(code);
    return {
      status: state.cancelled ? "cancelled" : p.status, size: p.size, codes,
      offer: !state.cancelled && p.status === "offered" ? { ...p.offer } : null,
      locked: p.status === "confirmed" && (p.problem === "absent" || p.seats.some(s => s.arrived !== null)),
      hostLate: confirmed && hostLate,
      help: confirmed && (p.problem || hostLate) ? "contact-host" : null,
    };
  }

  function scan(actor: string, startsAt: string, code: string) {
    const now = refresh();
    if (startsAt !== crew.startsAt) return { status: "wrong-date" };
    if (now < opensAt || now >= closesAt) return { status: "closed" };
    if (!state.cancelled && totals(state).confirmed > state.capacity) return { status: "unavailable" };
    const next = transitionRoster(state, actor, { type: "scan", code }, now, []);
    state = next.state;
    if (next.result === "invalid" && issued.has(code)) return { status: "cancelled" };
    return "at" in next ? { status: next.result, at: next.at } : { status: next.result };
  }

  function form() {
    refresh();
    return { partyLimit, questions: questions.map((q) => ({ ...q })), remaining: totals(state).remaining };
  }
  type PublicDate = Pick<SocialCrewPublicPreviewDTO, "kind" | "crewId" | "hostHandle" | "startsAt" | "acceptsRequests">;
  function connect(actor: string, published: () => PublicDate | null) {
    if (actor !== owner || crew.visibility !== "open") return null;
    function authorised() {
      const now = refresh();
      if (state.cancelled || now >= start) return false;
      const date = published();
      return date?.kind === "public" && date.acceptsRequests === true
        && date.crewId === crew.crewId && date.startsAt === crew.startsAt && date.hostHandle === crew.owner.handle;
    }
    if (!authorised()) return null;
    return localRegistrations(authorised, (id) => state.parties.find((p) => p.id === id), act);
  }
  function move(actor: string, startsAt: string, endsAt: number) {
    const now = refresh();
    const next = Date.parse(startsAt);
    if (actor !== owner || state.cancelled || start <= now || !(next > now && next < endsAt) || totals(state).arrived) return false;
    start = next;
    crew.startsAt = startsAt;
    opensAt = next - 3_600_000;
    closesAt = endsAt;
    state = {
      ...state, closesAt,
      parties: state.parties.map((party) => {
        if (party.status === "offered") return { id: party.id, size: party.size, status: "waiting" };
        if (party.status !== "confirmed") return party;
        return { ...party, seats: party.seats.map(() => ({ code: randomUUID(), arrived: null })) };
      }),
    };
    return true;
  }
  function permissions(actor: string) {
    const role = state.roles.get(actor);
    const manage = !!role && canManageCrew(role);
    return { manage, scan: state.staff.includes(actor) || manage };
  }
  function publish(actor: string, visible: boolean) {
    if (actor === owner) crew.visibility = visible ? "open" : "private";
  }
  function restore(parties: Roster["parties"], staff: string[], managers: string[], sequence: number, cancelled: boolean, occupiedElsewhere: number) {
    const nextRoles = new Map(roles);
    for (const id of managers) nextRoles.set(id, "cohost");
    state = { ...state, roles: nextRoles, parties, staff, sequence, cancelled, occupiedElsewhere };
  }
  return { act, guest, host, scan, form, connect, move, permissions, publish, restore, saved: () => state };
}
