// OpenRouteService foot-walking provider — the keyed half of the road-route
// chain. Given two stop coordinates it returns the real pavement geometry ORS
// draws between them, or null, and then the map draws no line for that leg.
//
// KEYS: ORS_API_KEY, SERVER-SIDE ONLY. Absent ⇒ this returns null WITHOUT any
// network call (the documented keyless fail-soft default the test doctrine
// exercises — see lib/weatherProvider.ts for the same keyless-fetcher shape).
// Because the fetch is server-side, the key never ships to the browser and no
// CSP connect-src edit is needed (the HeiGIT API is reached from our
// own server, not the client).
//
// EVERY failure is soft: a missing key, a non-200, a malformed payload, a
// network error or an abort all resolve to null. A leg that cannot be routed
// is measured straight and left off the map; the map never breaks.
// Diagnostics contain only fixed failure categories and HTTP status. Never log
// coordinates, credentials, response bodies or exception text. Caught caller
// aborts are silent, and an already-aborted signal prevents a provider call.

import { isValidLngLat, type LngLat, type WalkStep } from "@/lib/walkRoute";
import { log } from "@/lib/log";

/** The GeoJSON directions endpoint — returns a LineString FeatureCollection. */
export const ORS_FOOT_WALKING_URL =
  "https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson";

// Per-call ORS deadline. Without it a hung foot-walking request rides the
// platform timeout — one slow leg stalling the whole route while the client
// waits on the map. When it fires the fetch aborts, the catch below degrades
// the leg to null, and the map leaves that leg out. 4s is comfortably
// above ORS's usual sub-second reply while still bounding a stall. Injectable
// (opts.timeoutMs) so tests prove the deadline path without a real wait.
const WALK_LEG_TIMEOUT_MS = 4000;

// Bound a fetch to `timeoutMs`, honouring any caller signal too, without
// depending on AbortSignal.any/timeout being present. The returned signal
// aborts when either the deadline elapses or the caller's signal fires; `clear`
// releases the timer and caller listener after every outcome.
function deadlineSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const onAbort = () => controller.abort(callerSignal?.reason);
  const timer = setTimeout(() => {
    controller.abort(new DOMException("walk-route ORS timeout", "TimeoutError"));
  }, timeoutMs);
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort(callerSignal.reason);
    else callerSignal.addEventListener("abort", onAbort, { once: true });
  }
  return { signal: controller.signal, clear: () => {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onAbort);
  } };
}

/** Trimmed ORS_API_KEY, or null when unset/blank (the keyless default). */
export function orsApiKey(): string | null {
  const key = process.env.ORS_API_KEY?.trim();
  return key ? key : null;
}

/** Injectable fetch so route/provider tests stay hermetic (no live network). */
export type WalkRouteFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

const defaultFetch: WalkRouteFetch = (url, init) => fetch(url, init);

export type RoutedWalkLeg = {
  coordinates: LngLat[];
  /** ORS summary.duration in seconds when present. */
  durationSeconds: number | null;
  /** Turns, when ORS names them against an unbroken path. */
  steps?: WalkStep[];
};

function parseOrsSteps(segments: unknown, pointCount: number): WalkStep[] {
  if (!Array.isArray(segments)) return [];
  return segments.flatMap((segment: { steps?: unknown } | null) => {
    if (!Array.isArray(segment?.steps)) return [];
    return segment.steps.flatMap((step: { instruction?: unknown; way_points?: unknown } | null) => {
      const at: unknown = Array.isArray(step?.way_points) ? step.way_points[0] : null;
      const text = typeof step?.instruction === "string" ? step.instruction.trim().slice(0, 160) : "";
      return text && typeof at === "number" && Number.isInteger(at) && at >= 0 && at < pointCount ? [{ text, at }] : [];
    });
  });
}

// Pull the LineString coordinates and optional summary duration out of an ORS
// GeoJSON directions response. ORS coordinates are [lng, lat] (optionally with
// an elevation third element — we take the first two).
function parseOrsRoute(body: unknown): RoutedWalkLeg | null {
  const features = (body as { features?: unknown } | null)?.features;
  if (!Array.isArray(features) || features.length === 0) return null;
  const feature = features[0] as {
    geometry?: { type?: unknown; coordinates?: unknown };
    properties?: { summary?: { duration?: unknown }; segments?: unknown };
  } | null;
  const geometry = feature?.geometry;
  if (!geometry || geometry.type !== "LineString" || !Array.isArray(geometry.coordinates)) {
    return null;
  }
  const coords: LngLat[] = [];
  for (const point of geometry.coordinates) {
    if (!Array.isArray(point)) continue;
    const candidate: [number, number] = [Number(point[0]), Number(point[1])];
    if (isValidLngLat(candidate)) coords.push(candidate);
  }
  if (coords.length < 2) return null;
  const duration = Number(feature?.properties?.summary?.duration);
  // A dropped point would shift every turn after it, so then no turn is named.
  const steps = coords.length === geometry.coordinates.length
    ? parseOrsSteps(feature?.properties?.segments, coords.length) : [];
  return {
    coordinates: coords,
    durationSeconds: Number.isFinite(duration) && duration >= 0 ? duration : null,
    ...(steps.length > 0 ? { steps } : {}),
  };
}

export type FetchWalkLegOptions = {
  /** Explicit key (tests). Omit to read ORS_API_KEY; null forces the keyless path. */
  apiKey?: string | null;
  doFetch?: WalkRouteFetch;
  signal?: AbortSignal;
  /** Per-call deadline in ms; defaults to WALK_LEG_TIMEOUT_MS. Injectable for tests. */
  timeoutMs?: number;
};

export type WalkLegAttempt = { route: RoutedWalkLeg | null; retryable: boolean };

// Fetch the routed pavement geometry and metadata for ONE leg (two ordered
// stops). A timeout, a network error or a 5xx is retryable. A missing key, a
// caller abort, a 4xx or a malformed payload is not.
export async function requestWalkLeg(
  from: LngLat,
  to: LngLat,
  opts: FetchWalkLegOptions = {},
): Promise<WalkLegAttempt> {
  const apiKey = opts.apiKey === undefined ? orsApiKey() : opts.apiKey;
  if (!apiKey || opts.signal?.aborted) return { route: null, retryable: false };
  const doFetch = opts.doFetch ?? defaultFetch;
  const { signal, clear } = deadlineSignal(opts.signal, opts.timeoutMs ?? WALK_LEG_TIMEOUT_MS);
  try {
    const response = await doFetch(ORS_FOOT_WALKING_URL, {
      method: "POST",
      headers: {
        Authorization: apiKey,
        "Content-Type": "application/json",
        Accept: "application/json, application/geo+json",
      },
      body: JSON.stringify({
        coordinates: [
          [from[0], from[1]],
          [to[0], to[1]],
        ],
        // A crawl is on foot. Without this ORS takes the harbour boat.
        options: { avoid_features: ["ferries"] },
      }),
      signal,
    });
    if (!response.ok) {
      log("error", "walk_route.provider_failed", { reason: "http", status: response.status });
      return { route: null, retryable: response.status >= 500 };
    }
    const route = parseOrsRoute(await response.json());
    if (!route) log("error", "walk_route.provider_failed", { reason: "invalid_response" });
    return { route, retryable: false };
  } catch {
    if (opts.signal?.aborted) return { route: null, retryable: false };
    log("error", "walk_route.provider_failed", { reason: signal.aborted ? "timeout" : "network_or_json" });
    return { route: null, retryable: true };
  } finally {
    clear();
  }
}

// Resolves to the ORS path on success, or null on any soft failure. The caller
// then has a straight-line distance for that leg and nothing to draw.
export async function fetchWalkLegRoute(
  from: LngLat,
  to: LngLat,
  opts: FetchWalkLegOptions = {},
): Promise<RoutedWalkLeg | null> {
  return (await requestWalkLeg(from, to, opts)).route;
}

// Geometry-only API used by lib/pubComparison.server.ts.
export async function fetchWalkLeg(
  from: LngLat,
  to: LngLat,
  opts: FetchWalkLegOptions = {},
): Promise<LngLat[] | null> {
  return (await fetchWalkLegRoute(from, to, opts))?.coordinates ?? null;
}
