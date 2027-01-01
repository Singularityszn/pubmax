import "server-only";

import { publicApiError } from "@/lib/apiError";
import { promises as fs } from "fs";
import path from "path";

import { haversineKm } from "@/lib/haversine";
import type { LastRideProviderId } from "@/lib/lastRide";
import { isLastRideLimited } from "@/lib/lastRideRateLimit";
import { londonWallClockDate } from "@/lib/londonWallTime";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import type { NearestPub } from "@/lib/tfl";
import { staticTimetableApplies } from "@/lib/tflTimetableDays";
import { displayVenueName } from "@/lib/venueDisplay";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

const NEAREST_PUB_COUNT = 3;
const MAX_AGE_S = 300;
const STALE_S = 3600;

type SlimVenueRow = {
  id?: string;
  name?: string;
  lat?: number;
  lng?: number;
  cheapestPrice?: number | null;
};

type LastRideStation = { id?: string; lat: number; lng: number } | null;

export type LastRideRouteConfig<TResult extends Record<string, unknown>> = {
  request: Request;
  rateLimitKey: string;
  cityPackSegment: string;
  nearestStation: (lat: number, lng: number) => LastRideStation;
  computeLastRide: (input: {
    lat: number;
    lng: number;
    nearestPubs: NearestPub[];
  }) => TResult;
  provenance: unknown;
  provider: LastRideProviderId;
  modeLabel: string;
  stationErrorFallback: string;
  catchErrorMessage: string;
};

const slimCache = new Map<string, SlimVenueRow[] | null>();

async function citySlimVenues(cityPackSegment: string): Promise<SlimVenueRow[]> {
  const cached = slimCache.get(cityPackSegment);
  if (cached) return cached;
  try {
    const file = path.join(
      /* turbopackIgnore: true */ process.cwd(),
      "public",
      "data",
      "cities",
      cityPackSegment,
      "venues_slim.json",
    );
    const payload = JSON.parse(
      await fs.readFile(/* turbopackIgnore: true */ file, "utf8"),
    ) as unknown;
    const next = (rowsFromSlimPayload(payload) ?? []) as SlimVenueRow[];
    slimCache.set(cityPackSegment, next);
    return next;
  } catch {
    return [];
  }
}

async function nearestPubsToStation(
  cityPackSegment: string,
  stationLat: number,
  stationLng: number,
): Promise<NearestPub[]> {
  const venues = await citySlimVenues(cityPackSegment);
  const withDistance = venues
    .filter(
      (v) =>
        typeof v.id === "string" &&
        !isVerifiedClosedVenue(v.id) &&
        typeof v.name === "string" &&
        Number.isFinite(v.lat) &&
        Number.isFinite(v.lng),
    )
    .map((v) => ({
      v,
      km: haversineKm([stationLng, stationLat], [v.lng as number, v.lat as number]),
    }));
  withDistance.sort((a, b) => a.km - b.km);
  return withDistance.slice(0, NEAREST_PUB_COUNT).map(({ v }) => ({
    id: v.id as string,
    name: displayVenueName(v.name as string),
    price: typeof v.cheapestPrice === "number" ? v.cheapestPrice : null,
  }));
}

function json(body: unknown, opts: { status?: number; cache?: boolean } = {}): Response {
  const { status = 200, cache = false } = opts;
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cache
        ? `public, s-maxage=${MAX_AGE_S}, stale-while-revalidate=${STALE_S}`
        : "no-store",
    },
  });
}

export async function runLastRideRoute<TResult extends Record<string, unknown>>({
  request,
  rateLimitKey,
  cityPackSegment,
  nearestStation,
  computeLastRide,
  provenance,
  provider,
  modeLabel,
  stationErrorFallback,
  catchErrorMessage,
}: LastRideRouteConfig<TResult>): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const lat = Number.parseFloat(params.get("lat") ?? "");
    const lng = Number.parseFloat(params.get("lng") ?? "");
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return publicApiError("Add valid lat and lng coordinates.", "INVALID_REQUEST", 400);
    }
    if (await isLastRideLimited(request, rateLimitKey)) {
      return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, {
        retryable: true,
      });
    }

    const nearest = nearestStation(lat, lng);
    const nearestPubs = nearest
      ? await nearestPubsToStation(cityPackSegment, nearest.lat, nearest.lng).catch(
          () => [] as NearestPub[],
        )
      : [];

    const result = computeLastRide({
      lat,
      lng,
      nearestPubs,
    });

    if (!result.station || !(result.station as { id?: string }).id) {
      return json(
        {
          ...result,
          station: null,
          error: (result.error as string | undefined) ?? stationErrorFallback,
          provenance: (result.provenance as unknown) ?? provenance,
        },
        { cache: false },
      );
    }

    const body = {
      ...result,
      decision: result.decision
        ? {
            ...(result.decision as Record<string, unknown>),
            destinationLabel: null,
          }
        : result.decision,
    };

    const trains = body.trains as unknown[] | undefined;
    // A cached ordinary time must not survive the 04:00 start of a holiday service day.
    const expires = new Date(Date.now() + (MAX_AGE_S + STALE_S) * 1000);
    const cache = (trains?.length ?? 0) > 0 && staticTimetableApplies(londonWallClockDate(expires), provider);
    return json(body, { cache });
  } catch {
    return json(
      {
        error: catchErrorMessage,
        station: null,
        trains: [],
        departures: [],
        nearestPubs: [],
        generatedAt: new Date().toISOString(),
        provider,
        modeLabel,
        provenance,
        staticFallback: true,
      },
      { cache: false },
    );
  }
}
