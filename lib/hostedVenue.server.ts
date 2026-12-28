import "server-only";

import { londonCalendarDate } from "@/lib/privateIdentity";
import { areaHolds, tableHold } from "@/lib/tableHolds";
import { canAnswerTableRequest, parseTableRequestPartySize, type OperatorTableRequest, type TableRequest } from "@/lib/tableRequests";
import type { VenueAreasRead } from "@/lib/venueAreas";

type Request = Pick<TableRequest, "id" | "venueId" | "partySize" | "date" | "time" | "delivery"> & Pick<OperatorTableRequest, "fixture">;
type Floor = { inventory: VenueAreasRead; existing: readonly OperatorTableRequest[] };
type Action =
  | { type: "hold"; areaId: string; partySize?: number }
  | { type: "accepted" | "declined" | "cancelled" };
type Row = Omit<Request, "delivery"> & {
  originalSize: number; from: number; until: number; deadline: number; revision: number;
} & (
  | { status: "pending" | "sent" | "cancelled" | "declined" | "expired" }
  | { status: "held" | "accepted"; areaId: string }
);
type Allocation = { areaId: string; partySize: number; from: number; until: number };

function assigned(row: Row): row is Extract<Row, { areaId: string }> {
  return row.status === "accepted" || row.status === "held";
}

function closed(row: Row) {
  return row.status === "cancelled" || row.status === "declined" || row.status === "expired";
}

// A table that leaves at 8pm does not overlap one arriving at 8pm.
function peak(allocations: Iterable<Allocation>, areaId: string, from: number, until: number) {
  const changes = new Map<number, number>();
  for (const hold of allocations) {
    if (hold.areaId !== areaId || hold.from >= until || hold.until <= from) continue;
    const arrival = Math.max(from, hold.from);
    const departure = Math.min(until, hold.until);
    changes.set(arrival, (changes.get(arrival) ?? 0) + hold.partySize);
    changes.set(departure, (changes.get(departure) ?? 0) - hold.partySize);
  }
  let occupied = 0;
  let maximum = 0;
  for (const [time, change] of [...changes].sort((a, b) => a[0] - b[0])) {
    if (!Number.isFinite(time)) return Infinity;
    occupied += change;
    maximum = Math.max(maximum, occupied);
  }
  return maximum;
}

function transition(row: Row, action: Action, now: number, available: (id: string) => number): Row | null {
  if (closed(row)) return null;
  const revision = row.revision + 1;
  switch (action.type) {
    case "cancelled":
      return { ...row, status: "cancelled", revision };
    case "declined":
      if (row.status !== "sent" && row.status !== "held") return null;
      if (!canAnswerTableRequest(null, "declined", row.date, londonCalendarDate(now))) return null;
      return { ...row, status: "declined", revision };
    case "hold": {
      if (row.status !== "sent" && !assigned(row)) return null;
      const size = parseTableRequestPartySize(action.partySize ?? row.partySize);
      if (size === null || available(action.areaId) < size) return null;
      if (assigned(row) && row.areaId === action.areaId && size === row.partySize) return null;
      return {
        ...row, status: row.status === "accepted" ? "accepted" : "held", areaId: action.areaId, partySize: size, revision,
      };
    }
    case "accepted":
      if (row.status !== "held" || available(row.areaId) < row.partySize) return null;
      if (!canAnswerTableRequest(null, "accepted", row.date, londonCalendarDate(now))) return null;
      return { ...row, status: "accepted", revision };
  }
}

/** One local operator floor. Never sends a request or copies the contact fields. */
export function createHostedVenue(venueId: string, floor: () => Floor, clock: () => number) {
  const rows = new Map<string, Row>();
  function refresh() {
    const now = clock();
    if (!Number.isSafeInteger(now)) throw new Error("Invalid venue clock");
    for (const [id, row] of rows) {
      if (closed(row) || now < (row.status === "accepted" ? row.until : row.deadline)) continue;
      rows.set(id, { ...row, revision: row.revision + 1, status: "expired" });
    }
    return now;
  }

  function available(areaId: string, from: number, until: number, now: number, except?: string) {
    if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until || until <= now) return 0;
    const { inventory, existing } = floor();
    if (inventory.status !== "ready") return 0;
    const area = inventory.areas.find((item) => item.id === areaId);
    if (!area || area.state !== "free" || area.seats === null || !Number.isSafeInteger(area.seats) || area.seats < 1) return 0;

    const allocations = new Map<string, Allocation>();
    for (const hold of areaHolds(existing, now, until)) allocations.set(hold.requestId, hold);
    const decided = new Set(existing.filter((r) => r.outcome !== null).map((r) => r.id));
    if (except && decided.has(except)) {
      const confirmed = allocations.get(except);
      const row = rows.get(except);
      if (!confirmed || confirmed.areaId !== areaId || confirmed.partySize !== row?.partySize
        || confirmed.from !== from || confirmed.until !== until) return 0;
    }
    for (const row of rows.values()) {
      if (assigned(row) && !decided.has(row.id)) allocations.set(row.id, row);
    }
    if (except) allocations.delete(except);
    return Math.max(0, area.seats - peak(allocations.values(), areaId, Math.max(now, from), until));
  }

  function remaining(areaId: string, from: number, until: number) {
    return available(areaId, from, until, refresh());
  }

  function project(row: Row, now: number) {
    const { id, venueId, status, partySize, revision, from, until } = row;
    const secured = row.status === "accepted" && available(row.areaId, from, until, now, id) >= partySize;
    return { id, venueId, status, partySize, revision, areaId: assigned(row) ? row.areaId : null, from, until, secured };
  }

  function read(id: string) {
    const now = refresh();
    const row = rows.get(id);
    return row ? project(row, now) : null;
  }

  function submit(request: Request, deadline: number) {
    const now = refresh();
    const { id, date, time, fixture, delivery } = request;
    if (request.venueId !== venueId || !id.trim() || (delivery !== "emailed" && delivery !== "pending")) return null;
    const partySize = parseTableRequestPartySize(request.partySize);
    const stay = tableHold(date, time, fixture !== null);
    if (!stay || partySize === null) return null;
    const existing = rows.get(id);
    if (existing) {
      if (existing.originalSize !== partySize || existing.date !== date || existing.time !== time
        || existing.fixture !== fixture || existing.deadline !== deadline) return null;
      if (existing.status !== "pending" || delivery !== "emailed") return project(existing, now);
      const sent: Row = { ...existing, status: "sent", revision: existing.revision + 1 };
      rows.set(id, sent);
      return project(sent, now);
    }
    if (!Number.isSafeInteger(deadline) || deadline <= now || deadline > stay.from) return null;
    const row: Row = {
      id, venueId, date, time, originalSize: partySize, partySize, fixture, ...stay, deadline, revision: 0,
      status: delivery === "emailed" ? "sent" : "pending",
    };
    rows.set(id, row);
    return project(row, now);
  }

  function apply(id: string, revision: number, action: Action) {
    const now = refresh();
    const row = rows.get(id);
    if (!row || row.revision !== revision) return null;
    const next = transition(row, action, now, (areaId) => available(areaId, row.from, row.until, now, row.id));
    if (!next) return null;
    rows.set(id, next);
    return project(next, now);
  }

  return { read, submit, apply, remaining };
}
