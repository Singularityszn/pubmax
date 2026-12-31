// The one walk a reader started from "Walking directions", held in this tab's
// memory for the map to draw. Never stored, never put in a URL.

import { distanceToPathMetres, polylineDistanceKm, type LngLat, type WalkStep } from "@/lib/walkRoute";
import { haversineKm } from "@/lib/haversine";

export type WalkTarget = { id: string | undefined; name: string; latitude: number; longitude: number };

let current: WalkTarget | null = null;
const listeners = new Set<() => void>();

export function readLiveWalk(): WalkTarget | null {
  return current;
}

function publish(next: WalkTarget | null): void {
  current = next;
  for (const listener of [...listeners]) listener();
}

/** False when no live map is listening, so the caller's own Maps link stands. */
export function startLiveWalk(target: WalkTarget): boolean {
  if (listeners.size === 0) return false;
  publish(target);
  return true;
}

export function endLiveWalk(): void {
  publish(null);
}

export function subscribeLiveWalk(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export type WalkProgress = {
  /** The path already walked, up to the nearest point on the route. */
  walked: LngLat[];
  /** The path still to walk, from the nearest point on the route. */
  ahead: LngLat[];
  metresLeft: number;
  /** How far the reader stands from the route. */
  metresOff: number;
  /** The next turn and the metres to it, or null when the route names none. */
  next: { text: string; metres: number } | null;
};

/** Closest point on one segment. Flat projection is fine at walking distance. */
function nearestOnSegment(point: LngLat, from: LngLat, to: LngLat): LngLat {
  const xScale = Math.cos((point[1] * Math.PI) / 180);
  const dx = (to[0] - from[0]) * xScale;
  const dy = to[1] - from[1];
  const square = dx * dx + dy * dy;
  if (square === 0) return from;
  const along = ((point[0] - from[0]) * xScale * dx + (point[1] - from[1]) * dy) / square;
  const t = Math.max(0, Math.min(1, along));
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
}

/** A turn this close has been reached, so the next one is named. */
const TURN_REACHED_METRES = 8;

export function walkProgress(path: readonly LngLat[], steps: readonly WalkStep[], at: LngLat): WalkProgress {
  let segment = 1;
  let nearest = path[0]!;
  let best = Number.POSITIVE_INFINITY;
  for (let index = 1; index < path.length; index += 1) {
    const candidate = nearestOnSegment(at, path[index - 1]!, path[index]!);
    const metres = haversineKm(at, candidate) * 1000;
    if (metres < best) {
      best = metres;
      nearest = candidate;
      segment = index;
    }
  }
  const ahead = [nearest, ...path.slice(segment)];
  let next: WalkProgress["next"] = null;
  for (const step of steps) {
    if (step.at < segment) continue;
    const metres = polylineDistanceKm([nearest, ...path.slice(segment, step.at + 1)]) * 1000;
    if (metres <= TURN_REACHED_METRES) continue;
    next = { text: step.text, metres };
    break;
  }
  const walked = [...path.slice(0, segment), nearest];
  return { walked, ahead, metresLeft: polylineDistanceKm(ahead) * 1000, metresOff: distanceToPathMetres(at, path), next };
}
