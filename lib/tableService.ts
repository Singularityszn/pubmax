import { tableHold } from "@/lib/tableHolds";
import type { TableRequestOutcome } from "@/lib/tableRequests";

export type WalkIn = {
  id: string;
  size: number;
  joinedAt: string;
  areaId: string | null;
  seatedAt: string | null;
};

export type TableFloor = { open: boolean; revision: number; parties: WalkIn[] };
export type GuestTable = {
  id: string;
  partySize: number;
  date: string;
  time: string;
  outcome: TableRequestOutcome | null;
  confirmed: boolean;
  ended?: boolean;
  cancellationClosed?: boolean;
};
/** Guest withdrawal stops at the end of the ordinary two-hour stay. */
export function guestCancellationClosed(date: string, time: string, now: number): boolean {
  const stay = tableHold(date, time, false);
  return !stay || stay.until <= now;
}

export type GuestTables = { open: boolean; requests: GuestTable[] };

export type FloorChange =
  | { type: "open"; revision: number }
  | { type: "close"; revision: number }
  | { type: "join"; id: string; size: number }
  | { type: "seat"; id: string; areaId: string }
  | { type: "leave"; id: string; areaId: string | null }
  | { type: "confirm"; revision: number; id: string; areaId: string; from: "accepted" | "waitlisted" | null };

const uuid = (id: unknown): id is string =>
  typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

export function tableRevision(value: unknown = 0): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < 2_147_483_647 ? value : null;
}

export function readFloorChange(value: unknown): FloorChange | null {
  if (!value || typeof value !== "object") return null;
  const { type, revision, id, areaId, size, from } = value as Record<string, unknown>;
  if (type === "open" || type === "close") {
    return typeof revision === "number" && tableRevision(revision) !== null ? { type, revision } : null;
  }
  if (!uuid(id)) return null;
  if (type === "join" && typeof size === "number" && Number.isInteger(size) && size >= 1 && size <= 20) return { type, id, size };
  if (type === "leave" && (areaId === null || uuid(areaId))) return { type, id, areaId };
  if (!uuid(areaId)) return null;
  if (type === "seat") return { type, id, areaId };
  const seen = tableRevision(revision);
  if (type === "confirm" && seen !== null && (from === null || from === "waitlisted" || from === "accepted")) {
    return { type, id, areaId, from, revision: seen };
  }
  return null;
}

export const WALK_IN_STAY = 2 * 60 * 60 * 1000;

type Stay = { areaId: string; from: number; until: number; partySize: number };

// Free throughout the stay. A departure at the instant of arrival frees seats.
export function seatsLeft(areaId: string, seats: number, from: number, until: number, stays: readonly Stay[]): number {
  const changes: [number, number][] = [];
  for (const row of stays) {
    if (row.areaId !== areaId || row.from >= until || row.until <= from) continue;
    changes.push([Math.max(row.from, from), row.partySize], [row.until, -row.partySize]);
  }
  let free = seats;
  for (const [, change] of changes.sort(([a, x], [b, y]) => a - b || x - y)) {
    seats -= change;
    free = Math.min(free, seats);
  }
  return Math.max(0, free);
}
