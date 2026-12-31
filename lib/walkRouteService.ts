import "server-only";

import { storedWalkLeg } from "@/lib/curatedWalkLegs.server";
import { log } from "@/lib/log";
import {
  legCacheKey,
  stopPairs,
  straightLegCoordinates,
  WALK_ROUTE_MAX_STOPS,
  type LngLat,
  type ViewerWalk,
  type WalkLeg,
} from "@/lib/walkRoute";
import { reserveOrsBudget } from "@/lib/walkRouteBudget";
import { orsApiKey, requestWalkLeg, type RoutedWalkLeg } from "@/lib/walkRouteProvider";
import { walkRouteStore } from "@/lib/walkRouteStore";

const ATTEMPT_TIMEOUTS_MS = [4000, 2500] as const;

async function routeLeg(
  from: LngLat,
  to: LngLat,
  apiKey: string,
  signal: AbortSignal,
): Promise<RoutedWalkLeg | null> {
  for (const timeoutMs of ATTEMPT_TIMEOUTS_MS) {
    if (signal.aborted) return null;
    let reservation;
    try {
      reservation = await reserveOrsBudget(Date.now(), signal);
    } catch {
      log("error", "walk_route.budget_unavailable");
      return null;
    }
    if (!reservation) return null;
    try {
      if (!reservation.commit()) return null;
      const { route, retryable } = await requestWalkLeg(from, to, { signal, apiKey, timeoutMs });
      if (route) return route;
      if (!retryable) return null;
    } finally {
      await reservation.release();
    }
  }
  return null;
}

export async function resolveWalkLegs(stops: LngLat[], signal: AbortSignal): Promise<WalkLeg[]> {
  const pairs = stopPairs(stops);
  if (pairs.length === 0) return [];
  const store = walkRouteStore();
  const apiKey = orsApiKey();
  return Promise.all(pairs.map(async ({ fromIndex, toIndex, from, to }): Promise<WalkLeg> => {
    const straight: WalkLeg = { fromIndex, toIndex, coordinates: straightLegCoordinates(from, to), source: "straight" };
    if (toIndex >= WALK_ROUTE_MAX_STOPS) return straight;
    const stored = storedWalkLeg(from, to);
    if (stored) return { fromIndex, toIndex, coordinates: stored, source: "ors" };
    const key = legCacheKey(from, to);
    const cached = await store.getLeg(key);
    if (cached) return { fromIndex, toIndex, coordinates: cached, source: "ors" };
    const coordinates = apiKey && (await routeLeg(from, to, apiKey, signal))?.coordinates;
    if (coordinates) {
      await store.putLeg(key, coordinates);
      return { fromIndex, toIndex, coordinates, source: "ors" };
    }
    return straight;
  }));
}

/** A walk from where the reader stands. It is never cached: the start is theirs. */
export async function resolveViewerWalk(from: LngLat, to: LngLat, signal: AbortSignal): Promise<ViewerWalk> {
  const apiKey = orsApiKey();
  const route = apiKey ? await routeLeg(from, to, apiKey, signal) : null;
  return route
    ? { source: "ors", coordinates: route.coordinates, steps: route.steps ?? [] }
    : { source: "straight", coordinates: straightLegCoordinates(from, to), steps: [] };
}
