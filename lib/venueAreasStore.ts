// Venue areas store - dual backend (process-memory + Supabase
// public.venue_areas, migration 0336).
//
// Browser roles hold no grant on the table. Every change goes through a guarded
// function, so two staff who tap at once cannot both win.
//
// The app can deploy before 0336 is applied. Until then the read answers
// `unready`, and the pub's page says so.

import "server-only";

import { randomUUID } from "crypto";

import {
  VENUE_AREA_LIMIT,
  isVenueAreaState,
  transitionVenueArea,
  type VenueArea,
  type VenueAreaState,
  type VenueAreasRead,
} from "@/lib/venueAreas";
import { admin, createDualBackendStore, createFailSoftGuard, whereVenueIdIn } from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";

const TABLE = "venue_areas";

export type VenueAreasStore = {
  /** A pub's areas in the order it added them. THROWS on a failed read. */
  list(venueId: string): Promise<VenueAreasRead>;
  /** Null when the pub has that name already or its list is full. THROWS on a hard failure. */
  add(venueId: string, name: string, seats: number | null, now?: number): Promise<VenueArea | null>;
  /** Null when the area is not this pub's, or another tap got there first. THROWS on a hard failure. */
  setState(venueId: string, id: string, from: VenueAreaState, revision: number, to: VenueAreaState, now?: number): Promise<VenueArea | null>;
  /** False when the pub had no such area. THROWS on a hard failure. */
  remove(venueId: string, id: string): Promise<boolean>;
};

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = VenueArea & { venueId: string; createdAt: string };
const byId = new Map<string, Held>();

/** Memory equivalent of the table request's area foreign key. */
export function memoryAreaVenue(id: string): string | undefined {
  return byId.get(id)?.venueId;
}

export function removeMemoryArea(ids: string[], id: string) {
  const area = byId.get(id);
  return !!area && ids.includes(area.venueId) && byId.delete(id);
}

export function memoryHasGroupArea(ids: readonly string[]): boolean {
  return [...byId.values()].some(row => ids.includes(row.venueId) && (row.seats ?? 0) >= 6);
}

export function memoryAreaSeats(id: string): number | null {
  const area = byId.get(id);
  return area?.state === "free" ? area.seats : 0;
}

function shown({ id, name, seats, state, revision, stateAt }: Held): VenueArea {
  return { id, name, seats, state, revision, stateAt };
}

async function heldFor(venueId: string): Promise<Held[]> {
  const venueIds = await storedVenueIds(venueId);
  return [...byId.values()]
    .filter((area) => venueIds.includes(area.venueId))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

const memoryVenueAreasStore: VenueAreasStore = {
  async list(venueId) {
    return { status: "ready", areas: (await heldFor(venueId)).map(shown) };
  },

  async add(venueId, name, seats, now = Date.now()) {
    const held = await heldFor(venueId);
    if (held.length >= VENUE_AREA_LIMIT || held.some((area) => area.name.toLowerCase() === name.toLowerCase())) return null;
    const at = new Date(now + held.length).toISOString();
    const area: Held = { id: randomUUID(), venueId, name, seats, state: "free", revision: 0, stateAt: at, createdAt: at };
    byId.set(area.id, area);
    return shown(area);
  },

  async setState(venueId, id, from, revision, to, now = Date.now()) {
    const held = (await heldFor(venueId)).find((area) => area.id === id);
    if (!held) return null;
    const next = transitionVenueArea(shown(held), from, revision, to, now);
    if (next.revision === held.revision) return null;
    byId.set(id, { ...held, ...next });
    return next;
  },

  async remove(venueId, id) {
    return removeMemoryArea(await storedVenueIds(venueId), id);
  },
};

// ── Supabase ─────────────────────────────────────────────────────────────────
const { guard } = createFailSoftGuard({ tag: "venue-areas", tables: TABLE, migrationHint: "apply migration 0336" });

function fromRow(row: Record<string, unknown>): VenueArea | null {
  const { id, name, seats, state, revision, state_at: stateAt } = row;
  if (typeof id !== "string" || typeof name !== "string" || !isVenueAreaState(state)
    || typeof revision !== "number" || typeof stateAt !== "string" || (seats !== null && typeof seats !== "number")) {
    return null;
  }
  return { id, name, seats, state, revision, stateAt };
}

function oneRow(data: unknown, error: { message: string } | null): VenueArea | null {
  if (error) throw new Error(error.message);
  const [row] = Array.isArray(data) ? data : [];
  if (!row) return null;
  const area = fromRow(row as Record<string, unknown>);
  if (!area) throw new Error("venue area could not be read");
  return area;
}

const supabaseVenueAreasStore: VenueAreasStore = {
  async list(venueId) {
    return guard<VenueAreasRead>({
      context: "list",
      onSchemaMiss: async () => ({ status: "unready", areas: [] }),
      run: async () => {
        const { data, error } = await whereVenueIdIn(admin().from(TABLE).select("*"), await storedVenueIds(venueId))
          .order("created_at").order("id").limit(VENUE_AREA_LIMIT);
        if (error) throw new Error(error.message);
        const areas = (Array.isArray(data) ? data : []).map((row) => fromRow(row as Record<string, unknown>));
        if (areas.includes(null)) throw new Error("venue area could not be read");
        return { status: "ready", areas: areas as VenueArea[] };
      },
    });
  },

  async add(venueId, name, seats) {
    const { data, error } = await admin().rpc("add_venue_area", {
      p_venue_id: venueId, p_venue_ids: await storedVenueIds(venueId), p_name: name, p_seats: seats,
    });
    return oneRow(data, error);
  },

  async setState(venueId, id, from, revision, to) {
    const { data, error } = await admin().rpc("set_venue_area_state", {
      p_id: id, p_venue_ids: await storedVenueIds(venueId), p_from: from, p_revision: revision, p_to: to,
    });
    return oneRow(data, error);
  },

  async remove(venueId, id) {
    const { data, error } = await whereVenueIdIn(admin().from(TABLE).delete(), await storedVenueIds(venueId))
      .eq("id", id).select("id");
    if (error) throw new Error(error.message);
    return (Array.isArray(data) ? data : []).length > 0;
  },
};

export const venueAreasStore = createDualBackendStore(memoryVenueAreasStore, supabaseVenueAreasStore);
