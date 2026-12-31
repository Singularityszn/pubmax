import { currentTrainService, serviceDayEnd } from "@/lib/tflDailyTimetable";
import type { CityId } from "@/lib/cities";
import {
  lastRideFetchUrl,
  type LastRideResult,
} from "@/lib/lastRide";

const STABLE_CACHE_TTL_MS = 60_000;
const CLIENT_CACHE_LIMIT = 32;

export type LastRidePayload = Partial<LastRideResult> & { error?: string };
type CacheEntry = {
  expiresAt: number;
  promise: Promise<LastRidePayload>;
};

const stableResultCache = new Map<string, CacheEntry>();
const liveRequests = new Map<string, Promise<LastRidePayload>>();

function trimCache(): void {
  while (stableResultCache.size > CLIENT_CACHE_LIMIT) {
    const oldestKey = stableResultCache.keys().next().value as string | undefined;
    if (!oldestKey) return;
    stableResultCache.delete(oldestKey);
  }
}

function fetchLastRide(url: string, end: number, cityId: CityId): Promise<LastRidePayload> {
  return fetch(url)
    .then((response) =>
      response.ok
        ? response.json()
        : Promise.reject(new Error(String(response.status))),
    )
    .then((data: LastRidePayload) => {
      if (cityId === "london" ? !currentTrainService(data.generatedAt, end) : Date.now() >= end) {
        throw new Error("Service day changed");
      }
      return data;
    });
}

function stablePayload(data: LastRidePayload): LastRidePayload {
  const stable = { ...data };
  delete stable.decision;
  stable.departures = data.departures?.map((departure) => ({
    ...departure,
    live: false,
  }));
  return stable;
}

export function loadStableLastRide(
  cityId: CityId,
  lat: number,
  lng: number,
): Promise<LastRidePayload> | null {
  if (cityId !== "london") return null;
  const liveUrl = lastRideFetchUrl(cityId, lat, lng);
  if (!liveUrl) return null;
  const url = `${liveUrl}&scope=stable`;
  const now = Date.now();
  const end = serviceDayEnd(new Date(now));
  const cached = stableResultCache.get(url);
  if (cached && cached.expiresAt > now) {
    stableResultCache.delete(url);
    stableResultCache.set(url, cached);
    return cached.promise;
  }
  if (cached) stableResultCache.delete(url);

  const promise = fetchLastRide(url, end, cityId)
    .then(stablePayload)
    .catch((error: unknown) => {
      if (stableResultCache.get(url)?.promise === promise) stableResultCache.delete(url);
      throw error;
    });
  stableResultCache.set(url, { expiresAt: Math.min(end, now + STABLE_CACHE_TTL_MS), promise });
  trimCache();
  return promise;
}

export function loadLastRide(
  cityId: CityId,
  lat: number,
  lng: number,
): Promise<LastRidePayload> | null {
  const url = lastRideFetchUrl(cityId, lat, lng);
  if (!url) return null;
  const end = serviceDayEnd(new Date());
  const key = `${end}:${url}`;
  const pending = liveRequests.get(key);
  if (pending) return pending;

  const promise = fetchLastRide(url, end, cityId).finally(() => {
    if (liveRequests.get(key) === promise) liveRequests.delete(key);
  });
  liveRequests.set(key, promise);
  return promise;
}

export function prefetchLastRide(cityId: CityId, lat: number, lng: number): void {
  void loadStableLastRide(cityId, lat, lng)?.catch(() => {
    // Prefetch is opportunistic. LastTrainCard owns the visible fallback.
  });
}

export function __resetLastRideClientCache(): void {
  stableResultCache.clear();
  liveRequests.clear();
}
