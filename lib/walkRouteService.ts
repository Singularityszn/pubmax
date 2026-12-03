import "server-only";

import { log } from "@/lib/log";
import {
  legCacheKey,
  stopPairs,
  straightLegCoordinates,
  WALK_ROUTE_MAX_STOPS,
  type LngLat,
  type WalkLeg,
} from "@/lib/walkRoute";
import { reserveOrsBudget } from "@/lib/walkRouteBudget";
import { orsApiKey, requestWalkLeg } from "@/lib/walkRouteProvider";
import { walkRouteStore } from "@/lib/walkRouteStore";

const ATTEMPT_TIMEOUTS_MS = [4000, 2500] as const;

async function routeLeg(
  from: LngLat,
  to: LngLat,
  apiKey: string,
  signal: AbortSignal,
): Promise<LngLat[] | null> {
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
      if (route) return route.coordinates;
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
    const key = legCacheKey(from, to);
    const cached = await store.getLeg(key);
    if (cached) return { fromIndex, toIndex, coordinates: cached, source: "ors" };
    const coordinates = apiKey && await routeLeg(from, to, apiKey, signal);
    if (coordinates) {
      await store.putLeg(key, coordinates);
      return { fromIndex, toIndex, coordinates, source: "ors" };
    }
    return straight;
  }));
}
