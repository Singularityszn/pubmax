import "server-only";

import { log } from "@/lib/log";
import { legCacheKey, stopPairs, straightLegCoordinates, type LngLat, type WalkLeg } from "@/lib/walkRoute";
import { reserveOrsBudget } from "@/lib/walkRouteBudget";
import { fetchWalkLeg, orsApiKey } from "@/lib/walkRouteProvider";
import { walkRouteStore } from "@/lib/walkRouteStore";

// Leave time for the second attempt and budget reads inside the client's deadline.
const ATTEMPT_TIMEOUTS_MS = [1500, 2500] as const;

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
      const coordinates = await fetchWalkLeg(from, to, { signal, apiKey, timeoutMs });
      if (coordinates) return coordinates;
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
    const key = legCacheKey(from, to);
    const cached = await store.getLeg(key);
    if (cached) return { fromIndex, toIndex, coordinates: cached, source: "ors" };
    const coordinates = apiKey && await routeLeg(from, to, apiKey, signal);
    if (coordinates) {
      await store.putLeg(key, coordinates);
      return { fromIndex, toIndex, coordinates, source: "ors" };
    }
    return { fromIndex, toIndex, coordinates: straightLegCoordinates(from, to), source: "straight" };
  }));
}
