import "server-only";

import { admin, selectStore } from "@/lib/storeBackend";
import { memoryOperatorProposalStore } from "@/lib/operatorProposalsStore";
import { keepsArea, tableHold, matchAtTable, matchesShown } from "@/lib/tableHolds";
import { TABLE_REQUEST_MAX_DAYS_AHEAD, type TableRequest } from "@/lib/tableRequests";
import { londonWallParts, londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import { WALK_IN_STAY, guestCancellationClosed, seatsLeft, type FloorChange, type TableFloor, type WalkIn } from "@/lib/tableService";
import { storedVenueIds } from "@/lib/venueAliases";
import { memoryVenueOperatorStore } from "@/lib/venueOperatorsStore";
import type { OperatorClaim } from "@/lib/venueOperators";
import { memoryAreaSeats, memoryAreaVenue, memoryHasGroupArea, removeMemoryArea } from "@/lib/venueAreasStore";

type Change = (FloorChange & { operator: string }) | { type: "withdraw"; id: string; requester: string };
type Binding = "bound" | "closed" | "changed";
type Audience = { revision: number; claims: [account: string, claim: string, created: string, reviewed: string | null][] };
type Command = Change | { type: "remove_area"; areaId: string; operator: string } | { type: "read" } | { type: "bind"; id: string; audience: string | null }
  | { type: "delivery"; id: string | null; limit: number };
type Result = TableFloor | Audience | boolean | Binding | null;
type Run = (ids: string[], action: Command) => Promise<Result>;
const attempts = new Map<string, { audience: string | null; expires: number }>();
const floors = new Map<string, TableFloor>();
const optIns = new Map<string, OperatorClaim>();
const closed = new Map<string, number>();

export function resetFloors() {
  floors.clear();
  optIns.clear();
  attempts.clear();
  closed.clear();
}

const hour = 3_600_000;
const live = (party: WalkIn, now: number) => party.seatedAt
  ? Date.parse(party.seatedAt) + WALK_IN_STAY > now : Date.parse(party.joinedAt) + 4 * hour > now;

// Hosted table allocations require Supabase. The memory backend shares
// places between the ordinary requests, screenings and walk-ins it supports.
export async function memoryTableStays(venue: string) {
  const matches = matchesShown(await memoryOperatorProposalStore.listAcceptedForVenue(venue));
  return ({ date, time, reservationUntil }: Pick<TableRequest, "date" | "time" | "reservationUntil">) =>
    tableHold(date, time, matchAtTable(date, time, matches) !== null, reservationUntil);
}
type StayFor = Awaited<ReturnType<typeof memoryTableStays>>;

// The busiest instant, not the total number of groups across the whole stay.
export function fitsArea(requests: Map<string, TableRequest>, stayFor: StayFor, area: string, size: number, from: number, until: number, except?: string) {
  const seats = memoryAreaSeats(area);
  if (!seats) return false;
  const stays = [];
  for (const row of requests.values()) {
    if (row.id === except || row.areaId !== area || !keepsArea(row.outcome)) continue;
    const stay = stayFor(row);
    if (stay) stays.push({ ...stay, areaId: area, partySize: row.partySize });
  }
  for (const floor of floors.values()) for (const party of floor.parties) {
    if (party.areaId !== area || !party.seatedAt) continue;
    const start = Date.parse(party.seatedAt);
    stays.push({ areaId: area, from: start, until: start + WALK_IN_STAY, partySize: party.size });
  }
  // A move, a confirmation and a walk-in all compete for the time still left.
  const start = Math.max(from, Date.now());
  return start < until && seatsLeft(area, seats, start, until, stays) >= size;
}

function withdraw(requests: Map<string, TableRequest>, ids: string[], action: Extract<Change, { type: "withdraw" }>) {
  const row = requests.get(action.id);
  if (!row || row.delivery !== "emailed" || !ids.includes(row.venueId) || row.requesterUserId !== action.requester) return false;
  if (row.outcome !== null && row.outcome !== "accepted" && row.outcome !== "waitlisted") return false;
  if (guestCancellationClosed(row.date, row.time, Date.now())) return false;
  requests.set(row.id, { ...row, outcome: "cancelled", areaId: null, confirmed: false, reservationUntil: undefined, reservationRevision: (row.reservationRevision ?? 0) + 1 });
  return true;
}

async function activeFloor(venue: string, now: number): Promise<TableFloor> {
  const claim = optIns.get(venue);
  const current = claim && await memoryVenueOperatorStore.getForAccountVenue(claim.accountId, venue);
  const floor = floors.get(venue) ?? { open: false, revision: 0, parties: [] };
  if (claim && optIns.get(venue) === claim && (current !== claim || claim.verificationState !== "verified")) {
    optIns.delete(venue);
    floor.open = false;
    floor.revision++;
  }
  floor.parties = floor.parties.filter(row => {
    if (live(row, now)) return true;
    closed.set(row.id, Date.parse(row.joinedAt));
    return false;
  });
  for (const [id, joined] of closed) if (joined < now - 24 * hour) closed.delete(id);
  floors.set(venue, floor);
  return floor;
}

function toggle(venue: string, floor: TableFloor, action: Extract<FloorChange, { type: "open" | "close" }>, claim: OperatorClaim) {
  if (floor.revision !== action.revision || floor.open === (action.type === "open")) return false;
  if (action.type === "open") optIns.set(venue, claim);
  else optIns.delete(venue);
  floor.open = action.type === "open";
  floor.revision++;
  return true;
}

function bindAttempt(id: string, audience: string | null, now: number, existing: boolean): Binding {
  for (const [key, receipt] of attempts) if (receipt.expires <= now) attempts.delete(key);
  const held = attempts.get(id);
  if (held) return held.audience === null ? "closed" : held.audience === audience ? "bound" : "changed";
  if (existing) return "changed";
  const { year, month, day } = londonWallParts(new Date(now));
  const expires = audience ? now + 24 * hour : londonWallTimeToUtcMs(year, month, day + TABLE_REQUEST_MAX_DAYS_AHEAD + 1, 0);
  attempts.set(id, { audience, expires });
  return audience ? "bound" : "closed";
}

async function deliveryAudience(venue: string, key: string | null, limit: number, now: number): Promise<Audience | false> {
  const receipt = key && attempts.get(key);
  if (receipt && !receipt.audience && receipt.expires > now) return false;
  const floor = await activeFloor(venue, now);
  if (!floor.open) return false;
  const accounts = (await memoryVenueOperatorStore.verifiedOperatorAccountIds(venue)).sort().slice(0, limit);
  const claims: Audience["claims"] = [];
  for (const account of accounts) {
    const claim = await memoryVenueOperatorStore.getForAccountVenue(account, venue);
    if (claim?.verificationState !== "verified") return false;
    claims.push([account, claim.id, claim.createdAt, claim.reviewedAt ?? null]);
  }
  return { revision: floor.revision, claims };
}

function confirmRequest(
  requests: Map<string, TableRequest>, stayFor: StayFor, ids: string[], action: Extract<FloorChange, { type: "confirm" }>, now: number,
) {
  const row = requests.get(action.id);
  if (!row || row.delivery !== "emailed" || !ids.includes(row.venueId)) return false;
  const revision = row.reservationRevision ?? 0;
  const stay = stayFor(row);
  if (action.revision !== revision || row.confirmed || !stay || stay.until <= now || row.outcome !== action.from || !ids.includes(memoryAreaVenue(action.areaId) ?? "")
    || !fitsArea(requests, stayFor, action.areaId, row.partySize, stay.from, stay.until, row.id)) return false;
  requests.set(row.id, { ...row, outcome: "accepted", areaId: action.areaId, confirmed: true, reservationUntil: stay.until, reservationRevision: revision + 1 });
  return true;
}

function memory(requests: Map<string, TableRequest>): Run {
  return async (ids, action) => {
    const venue = ids[0]!;
    const now = Date.now();
    if (action.type === "delivery") return memoryHasGroupArea(ids) && deliveryAudience(venue, action.id, action.limit, now);
    if (action.type === "bind") return bindAttempt(action.id, action.audience, now, requests.has(action.id));
    if (action.type === "withdraw") return withdraw(requests, ids, action);
    const stayFor = await memoryTableStays(venue);
    const floor = await activeFloor(venue, now);
    if (action.type === "read") return { ...structuredClone(floor), open: floor.open && memoryHasGroupArea(ids) };
    if (action.type === "open" && !memoryHasGroupArea(ids)) return false;
    const claim = await memoryVenueOperatorStore.getForAccountVenue(action.operator, venue);
    if (claim?.verificationState !== "verified") return false;
    switch (action.type) {
      case "remove_area": {
        if (floor.parties.some(row => row.areaId === action.areaId)) return false;
        for (const row of requests.values()) {
          if (row.areaId === action.areaId && keepsArea(row.outcome) && (stayFor(row)?.until ?? 0) > now) return false;
        }
        return removeMemoryArea(ids, action.areaId);
      }
      case "open":
      case "close": return toggle(venue, floor, action, claim);
      case "join": {
        const existing = floor.parties.find(row => row.id === action.id);
        if (existing) return existing.size === action.size;
        if (floor.parties.length >= 100 || closed.has(action.id)) return false;
        floor.parties.push({ id: action.id, size: action.size, joinedAt: new Date(now).toISOString(), areaId: null, seatedAt: null });
        return true;
      }
      case "leave":
      case "seat": {
        const party = floor.parties.find(row => row.id === action.id);
        if (!party) return false;
        if (action.type === "leave") {
          if (party.areaId !== action.areaId) return false;
          floor.parties = floor.parties.filter(row => row !== party);
          closed.set(action.id, Date.parse(party.joinedAt));
          return true;
        }
        if (party.areaId || !ids.includes(memoryAreaVenue(action.areaId) ?? "")
          || !fitsArea(requests, stayFor, action.areaId, party.size, now, now + WALK_IN_STAY)) return false;
        party.areaId = action.areaId;
        party.seatedAt = new Date(now).toISOString();
        return true;
      }
      case "confirm": return confirmRequest(requests, stayFor, ids, action, now);
    }
  };
}

const durable: Run = async (ids, action) => {
  const { data, error } = await admin().rpc("table_service", { p_venues: ids, p_data: action });
  if (error?.code === "PGRST202") return null;
  if (error) throw new Error(error.message);
  return data as Result;
};

export function floorFor(requests: Map<string, TableRequest>) {
  const run = async (venue: string, action: Command) => selectStore(memory(requests), durable)(await storedVenueIds(venue), action);
  return {
    async read(venue: string) {
      const data = await run(venue, { type: "read" });
      if (data === null) return undefined; // 0349 is not installed.
      return data && typeof data === "object" && "parties" in data ? data : null;
    },
    async audience(venue: string, id: string | null, limit: number) {
      const data = await run(venue, { type: "delivery", id, limit });
      if (data === false || data === null) return null;
      if (typeof data !== "object" || !("claims" in data) || !Array.isArray(data.claims)) throw new Error("Table audience unavailable");
      return data;
    },
    async bind(venue: string, id: string, audience: string | null) {
      const data = await run(venue, { type: "bind", id, audience });
      if (data !== "bound" && data !== "closed" && data !== "changed") throw new Error("Table retry unavailable");
      return data;
    },
    async removeArea(venue: string, operator: string, areaId: string) {
      const result = await run(venue, { type: "remove_area", operator, areaId });
      if (result !== null) return result === true;
      // A stale RPC cache on a current database must never allow a direct delete.
      const { error } = await admin().from("table_requests").select("reservation_revision").limit(0);
      if (error?.code !== "42703") throw new Error("Cannot verify the area permissions");
      return null;
    },
    async change(venue: string, action: Change) {
      return await run(venue, action) === true;
    },
  };
}
