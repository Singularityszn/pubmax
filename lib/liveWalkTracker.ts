import { watchCurrentPosition } from "@/lib/mapLocationExposure";
import { mapReaderPositionFromGeolocation, mapReaderPositionMeasures } from "@/lib/mapReaderPosition";
import { discardBody } from "@/lib/responseBody";
import type { WalkTarget } from "@/lib/liveWalk";
import { LIVE_WALK_START, liveWalkView, transitionLiveWalk, type LiveWalkEvent, type LiveWalkView } from "@/lib/liveWalkMachine";
import { WALK_ROUTE_CLIENT_TIMEOUT_MS, type LngLat, type ViewerWalk } from "@/lib/walkRoute";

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
  let state = LIVE_WALK_START;
  let endWatch: (() => void) | null = null;

  const stop = () => {
    controller.abort();
    endWatch?.();
    endWatch = null;
  };

  const send = (event: LiveWalkEvent) => {
    if (controller.signal.aborted) return;
    const step = transitionLiveWalk(state, event, to);
    if (step.state !== state) {
      state = step.state;
      if (state.status === "arrived" || state.status === "refused") stop();
      onView(liveWalkView(state, to));
    }
    if (!step.effect) return;
    const { from, attempt } = step.effect;
    void askForWalk(from, to, controller.signal).catch(() => null)
      .then((walk) => send({ type: "routed", attempt, walk }));
  };

  endWatch = watchCurrentPosition(
    (fix) => {
      const position = mapReaderPositionFromGeolocation(fix);
      send(position && mapReaderPositionMeasures(position)
        ? { type: "fix", at: [position.lng, position.lat], accuracyMetres: position.accuracyMeters, now: Date.now() }
        : { type: "unclear" });
    },
    (error) => send({ type: error.code === PERMISSION_DENIED ? "refused" : "unclear" }),
    { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
  );
  return stop;
}
