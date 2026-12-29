import "server-only";

import { admin, selectStore } from "@/lib/storeBackend";
import { keepsArea, tableHold } from "@/lib/tableHolds";
import type { TableRequest } from "@/lib/tableRequests";
import { WALK_IN_STAY, seatsLeft, type FloorChange, type TableFloor, type WalkIn } from "@/lib/tableService";
import { storedVenueIds } from "@/lib/venueAliases";
import { memoryAreaSeats, memoryAreaVenue } from "@/lib/venueAreasStore";

type Command = FloorChange | { type: "withdraw"; id: string; requester: string } | { type: "read" };
type Run = (ids: string[], action: Command) => Promise<TableFloor | boolean | null>;
const floors = new Map<string, TableFloor>();
const closed = new Map<string, number>();

export function resetFloors() {
  floors.clear();
  closed.clear();
}

const hour = 3_600_000;
const live = (party: WalkIn, now: number) => party.seatedAt
  ? Date.parse(party.seatedAt) + WALK_IN_STAY > now : Date.parse(party.joinedAt) + 4 * hour > now;

// The busiest instant, not the total number of groups across the whole stay.
export function fitsArea(requests: Map<string, TableRequest>, area: string, size: number, from: number, until: number, except?: string) {
  const seats = memoryAreaSeats(area);
  if (!seats) return false;
  const stays = [];
  for (const row of requests.values()) {
    if (row.id === except || row.areaId !== area || !keepsArea(row.outcome)) continue;
    const stay = tableHold(row.date, row.time, false);
    if (stay) stays.push({ ...stay, areaId: area, partySize: row.partySize });
  }
  for (const floor of floors.values()) for (const party of floor.parties) {
    if (party.areaId !== area || !party.seatedAt) continue;
    const start = Date.parse(party.seatedAt);
    stays.push({ areaId: area, from: start, until: start + WALK_IN_STAY, partySize: party.size });
  }
  return seatsLeft(area, seats, from, until, stays) >= size;
}

function canWithdraw(row: TableRequest, requester: string) {
  return row.requesterUserId === requester && (row.outcome === null || row.outcome === "accepted" || row.outcome === "waitlisted");
}

function activeFloor(venue: string, now: number): TableFloor {
  const floor = floors.get(venue) ?? { open: false, revision: 0, parties: [] };
  floor.parties = floor.parties.filter(row => {
    if (live(row, now)) return true;
    closed.set(row.id, Date.parse(row.joinedAt));
    return false;
  });
  for (const [id, joined] of closed) if (joined < now - 24 * hour) closed.delete(id);
  floors.set(venue, floor);
  return floor;
}

function memory(requests: Map<string, TableRequest>): Run {
  return async (ids, action) => {
    const venue = ids[0]!;
    const now = Date.now();
    const floor = activeFloor(venue, now);
    switch (action.type) {
      case "read": return structuredClone(floor);
      case "open":
      case "close":
        if (floor.revision !== action.revision || floor.open === (action.type === "open")) return false;
        floor.open = action.type === "open";
        floor.revision++;
        return true;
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
          || !fitsArea(requests, action.areaId, party.size, now, now + WALK_IN_STAY)) return false;
        party.areaId = action.areaId;
        party.seatedAt = new Date(now).toISOString();
        return true;
      }
      case "withdraw":
      case "confirm": {
        const row = requests.get(action.id);
        if (!row || row.delivery !== "emailed" || !ids.includes(row.venueId)) return false;
        if (action.type === "withdraw") {
          if (!canWithdraw(row, action.requester)) return false;
          requests.set(row.id, { ...row, outcome: "cancelled", areaId: null, confirmed: false });
          return true;
        }
        const stay = tableHold(row.date, row.time, false);
        if (row.confirmed || !stay || stay.until <= now || row.outcome !== action.from || !ids.includes(memoryAreaVenue(action.areaId) ?? "")
          || !fitsArea(requests, action.areaId, row.partySize, Math.max(stay.from, now), stay.until, row.id)) return false;
        requests.set(row.id, { ...row, outcome: "accepted", areaId: action.areaId, confirmed: true });
        return true;
      }
    }
  };
}

const durable: Run = async (ids, action) => {
  const { data, error } = await admin().rpc("table_service", { p_venues: ids, p_data: action });
  if (error?.code === "PGRST202") return null;
  if (error) throw new Error(error.message);
  return data as TableFloor | boolean | null;
};

export function floorFor(requests: Map<string, TableRequest>) {
  const run = async (venue: string, action: Command) => selectStore(memory(requests), durable)(await storedVenueIds(venue), action);
  return {
    async read(venue: string) {
      const data = await run(venue, { type: "read" });
      return data && typeof data === "object" ? data : null;
    },
    async change(venue: string, action: Exclude<Command, { type: "read" }>) {
      return await run(venue, action) === true;
    },
  };
}
