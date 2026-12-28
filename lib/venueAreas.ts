// The parts of a pub that the pub names: "The snug", "Garden". Staff set each
// to free, held or full in one tap. PURE: the store is lib/venueAreasStore.ts
// and the one route is app/api/business/areas/route.ts.
//
// An area is the pub's own note of its floor. It is never a booking and it
// names no guest.

import { cleanText } from "@/lib/textClean";

export const VENUE_AREA_STATES = ["free", "held", "full"] as const;
export type VenueAreaState = (typeof VENUE_AREA_STATES)[number];

export const VENUE_AREA_LIMIT = 12;
export const VENUE_AREA_NAME_MAX = 40;
export const VENUE_AREA_SEATS_MAX = 500;

export type VenueArea = {
  id: string;
  name: string;
  seats: number | null;
  state: VenueAreaState;
  revision: number;
  /** When the state was last set. */
  stateAt: string;
};

/** `unready` until the areas table exists (0336). */
export type VenueAreasRead = { status: "ready" | "unready"; areas: VenueArea[] };

export function isVenueAreaState(value: unknown): value is VenueAreaState {
  return VENUE_AREA_STATES.some((state) => state === value);
}

/** The name as it is stored, or null when nothing readable is left. */
export function cleanVenueAreaName(value: unknown): string | null {
  return cleanText(value, VENUE_AREA_NAME_MAX) || null;
}

/** No seats is an answer. Anything else must be a whole number a room could hold. */
export function isVenueAreaSeats(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= VENUE_AREA_SEATS_MAX);
}

/**
 * The same rule as `set_venue_area_state` (0336). A tap lands only on the state
 * and revision the tapper saw. Anything else returns the area unchanged.
 */
export function transitionVenueArea(
  area: VenueArea,
  from: VenueAreaState,
  expectedRevision: number,
  to: VenueAreaState,
  now: number,
): VenueArea {
  if (area.state !== from || area.revision !== expectedRevision || from === to) return area;
  return { ...area, state: to, revision: area.revision + 1, stateAt: new Date(now).toISOString() };
}
