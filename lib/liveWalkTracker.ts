import { watchCurrentPosition } from "@/lib/mapLocationExposure";
import { mapReaderPositionFromGeolocation, mapReaderPositionMeasures } from "@/lib/mapReaderPosition";
import { haversineKm } from "@/lib/haversine";
import { discardBody } from "@/lib/responseBody";
import { walkProgress, type WalkProgress, type WalkTarget } from "@/lib/liveWalk";
import { VIEWER_WALK_MAX_KM, WALK_ROUTE_CLIENT_TIMEOUT_MS, type LngLat, type ViewerWalk } from "@/lib/walkRoute";

export type LiveWalkView =
  | { status: "finding" | "refused" | "lost" | "arrived" }
  | { status: "far"; km: number }
  | ({ status: "walking"; estimate: boolean } & WalkProgress);

const ARRIVED_METRES = 30;
/** The streets stop at the kerb, which can be this far from the pub's own point. */
const KERB_METRES = 100;
/** Further than this from the line, on two fixes running, is another route. */
const OFF_ROUTE_METRES = 50;
/** The router's daily allowance is shared, so one walk asks at most this often. */
const REROUTE_GAP_MS = 20_000;
const PERMISSION_DENIED = 1;

/** About 11 m: finer than a phone's own fix, and no more exact than the route needs. */
const roundFix = (value: number) => Math.round(value * 10_000) / 10_000;

async function askForWalk(from: LngLat, to: LngLat, signal: AbortSignal): Promise<ViewerWalk | null> {
  const response = await fetch("/api/walk-route", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ from: from.map(roundFix), to }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(WALK_ROUTE_CLIENT_TIMEOUT_MS)]),
  });
  if (response.ok) return (await response.json()) as ViewerWalk;
  discardBody(response);
  return null;
}

/** Follows the reader to a pub until they arrive or the returned stop is called. */
export function trackLiveWalk(target: WalkTarget, onView: (view: LiveWalkView) => void): () => void {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    queueMicrotask(() => onView({ status: "lost" }));
    return () => {};
  }
  const to: LngLat = [target.longitude, target.latitude];
  const controller = new AbortController();
  let walk: ViewerWalk | null = null;
  let at: LngLat | null = null;
  let asking = false;
  let askedAt = Number.NEGATIVE_INFINITY;
  let fixesOff = 0;
  let endWatch: (() => void) | null = null;

  const stop = () => {
    controller.abort();
    endWatch?.();
    endWatch = null;
  };

  const show = () => {
    if (controller.signal.aborted || !at || !walk) return;
    onView({ status: "walking", estimate: walk.source === "straight", ...walkProgress(walk.coordinates, walk.steps, at) });
  };

  const ask = async (from: LngLat) => {
    if (asking || Date.now() - askedAt < REROUTE_GAP_MS) return;
    asking = true;
    askedAt = Date.now();
    const answer = await askForWalk(from, to, controller.signal).catch(() => null);
    asking = false;
    if (controller.signal.aborted) return;
    // A straight line never replaces streets the reader already has.
    if (answer?.source === "ors" || !walk || walk.source === "straight") {
      walk = answer ?? { source: "straight", coordinates: [from, to], steps: [] };
      fixesOff = 0;
    }
    show();
  };

  const onFix = (fix: GeolocationPosition) => {
    if (controller.signal.aborted) return;
    const position = mapReaderPositionFromGeolocation(fix);
    if (!position || !mapReaderPositionMeasures(position)) {
      if (!at) onView({ status: "lost" });
      return;
    }
    at = [position.lng, position.lat];
    const km = haversineKm(at, to);
    const kerb = walk?.coordinates.at(-1);
    const atKerb = kerb && km * 1000 <= KERB_METRES && haversineKm(at, kerb) * 1000 <= ARRIVED_METRES / 2;
    if (km * 1000 <= ARRIVED_METRES || atKerb) {
      stop();
      onView({ status: "arrived" });
      return;
    }
    if (km > VIEWER_WALK_MAX_KM) {
      walk = null;
      onView({ status: "far", km });
      return;
    }
    if (!walk) {
      void ask(at);
      return;
    }
    const off = walkProgress(walk.coordinates, walk.steps, at).metresOff;
    fixesOff = off > OFF_ROUTE_METRES + position.accuracyMeters / 2 ? fixesOff + 1 : 0;
    if (fixesOff >= 2 || walk.source === "straight") void ask(at);
    show();
  };

  endWatch = watchCurrentPosition(
    onFix,
    (error) => {
      if (controller.signal.aborted) return;
      if (error.code === PERMISSION_DENIED) {
        stop();
        onView({ status: "refused" });
      } else if (!at) onView({ status: "lost" });
    },
    { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
  );
  return stop;
}
