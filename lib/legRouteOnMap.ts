// Directions to the next stop: the leg the reader opened from the Night card, and
// the way chosen for it (components/night/NightDirections.tsx), held for the map
// to draw (components/PubMapCanvas.tsx). In this tab's memory only: it is the
// reader's own pick for tonight, never stored or sent.

import type { LegOption } from "@/lib/legOptions";

export type LegRouteOnMap = {
  /** The leg it belongs to: "<from venue id>><to venue id>". */
  legKey: string;
  option: LegOption;
};

type Point = { lat: number; lng: number };

export type NightDirectionsLeg = {
  legKey: string;
  venueName: string;
  from: Point;
  to: Point;
  /** The plan's start; asked for only while it is still ahead. */
  departAt: string | null;
};

let current: LegRouteOnMap | null = null;
let directions: NightDirectionsLeg | null = null;
const listeners = new Set<() => void>();

export function readNightDirections(): NightDirectionsLeg | null {
  return directions;
}

export function openNightDirections(leg: NightDirectionsLeg): void {
  directions = leg;
  showLegRouteOnMap(current?.legKey === leg.legKey ? current : null);
}

/** The night moved on: directions for any other leg end. */
export function keepNightDirectionsFor(legKey: string | null): void {
  if ((directions ?? current) && (directions ?? current)!.legKey !== legKey) endNightDirections();
}

/** Close the directions and take their way off the map. */
export function endNightDirections(): void {
  if (!directions && !current) return;
  directions = null;
  showLegRouteOnMap(null);
}

export function readLegRouteOnMap(): LegRouteOnMap | null {
  return current;
}

/** Draw this option on the map, or clear it with null. */
export function showLegRouteOnMap(next: LegRouteOnMap | null): void {
  current = next;
  for (const listener of [...listeners]) listener();
}

export function subscribeLegRouteOnMap(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function legKeyFor(fromVenueId: string, toVenueId: string): string {
  return `${fromVenueId}>${toVenueId}`;
}

/**
 * The chosen way, only while its leg is tonight's current leg on the map: from
 * one stop to a later one, in the order the map draws the plan (`routeIds`),
 * because the group can skip a pub between them, and not behind tonight's next stop. A leg ahead is drawn: the
 * card can know of a check-in before the map has read the plan again. Anything
 * else draws nothing: a way kept from a leg the night has left, after the final
 * stop (no next stop), with no plan, or on a crawl the reader built (the map
 * then has no next stop for tonight).
 */
export function legRouteForCurrentLeg(
  choice: LegRouteOnMap | null,
  routeIds: readonly string[],
  nextVenueId: string,
): LegRouteOnMap | null {
  if (!choice || !nextVenueId) return null;
  const next = routeIds.indexOf(nextVenueId);
  if (next < 1) return null;
  const at = routeIds.findIndex((to, index) => routeIds.slice(0, index).some((from) => choice.legKey === legKeyFor(from, to)));
  return at >= next ? choice : null;
}
