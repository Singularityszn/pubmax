import { haversineKm } from "@/lib/haversine";
import { walkProgress, type WalkProgress } from "@/lib/liveWalk";
import { distanceToPathMetres, VIEWER_WALK_MAX_KM, type LngLat, type ViewerWalk } from "@/lib/walkRoute";
import { doorStep, doorStepsKm, drawnEnd } from "@/lib/walkRouteDraw";

/** The latest route request. Its attempt fences a late answer. */
type RouteAsk = { attempt: number; askedAt: number; open: boolean };

export type LiveWalkState =
  | { status: "finding"; at: LngLat | null; ask: RouteAsk | null }
  | { status: "lost"; ask: RouteAsk | null }
  | { status: "far"; km: number; ask: RouteAsk | null }
  | { status: "walking"; at: LngLat; walk: ViewerWalk; fixesOff: number; ask: RouteAsk }
  | { status: "refused" }
  | { status: "arrived" };

export type LiveWalkEvent =
  | { type: "fix"; at: LngLat; accuracyMetres: number; now: number }
  /** A fix too vague to use, or none at all. */
  | { type: "unclear" }
  | { type: "refused" }
  | { type: "routed"; attempt: number; walk: ViewerWalk | null };

export type LiveWalkStep = { state: LiveWalkState; effect?: { type: "ask"; from: LngLat; attempt: number } };

export type LiveWalkView =
  | { status: "finding" | "refused" | "lost" | "arrived" }
  | { status: "far"; km: number }
  /** `apart` when the street ends too far from the pub. `metresLeft` always counts the steps from the street to the pub. */
  | ({ status: "walking"; estimate: boolean; apart: boolean } & WalkProgress);

export const LIVE_WALK_START: LiveWalkState = { status: "finding", at: null, ask: null };

const ARRIVED_METRES = 30;
/** A vaguer fix can centre on the pub while the reader is streets away. */
const ARRIVED_ACCURACY_METRES = 50;
/** Further than this from the line, on two fixes running, is another route. */
const OFF_ROUTE_METRES = 50;
/** The router's daily allowance is shared, so one walk asks at most this often. */
const REROUTE_GAP_MS = 20_000;

type Following = Exclude<LiveWalkState, { status: "refused" | "arrived" }>;
type Fix = Extract<LiveWalkEvent, { type: "fix" }>;

function endsApart(walk: ViewerWalk, to: LngLat): boolean {
  const end = drawnEnd(walk.coordinates);
  return end !== undefined && doorStep(end, to) === "apart";
}

/** The end of the street counts as the pub only where the dots join the two. */
function hasArrived(state: Following, fix: Fix, km: number, to: LngLat): boolean {
  if (fix.accuracyMetres > ARRIVED_ACCURACY_METRES) return false;
  if (km * 1000 <= ARRIVED_METRES) return true;
  if (state.status !== "walking") return false;
  const kerb = state.walk.coordinates.at(-1);
  return kerb !== undefined && haversineKm(fix.at, kerb) * 1000 <= ARRIVED_METRES / 2 && !endsApart(state.walk, to);
}

function askFrom(ask: RouteAsk | null, fix: Fix): { ask: RouteAsk; effect: NonNullable<LiveWalkStep["effect"]> } | null {
  if (ask && (ask.open || fix.now - ask.askedAt < REROUTE_GAP_MS)) return null;
  const attempt = (ask?.attempt ?? 0) + 1;
  return { ask: { attempt, askedAt: fix.now, open: true }, effect: { type: "ask", from: fix.at, attempt } };
}

function onFix(state: Following, fix: Fix, to: LngLat): LiveWalkStep {
  const km = haversineKm(fix.at, to);
  if (hasArrived(state, fix, km, to)) return { state: { status: "arrived" } };
  if (km > VIEWER_WALK_MAX_KM) return { state: { status: "far", km, ask: state.ask } };
  if (state.status !== "walking") {
    const asked = askFrom(state.ask, fix);
    return { state: { status: "finding", at: fix.at, ask: asked?.ask ?? state.ask }, effect: asked?.effect };
  }
  const off = distanceToPathMetres(fix.at, state.walk.coordinates) > OFF_ROUTE_METRES + fix.accuracyMetres / 2;
  const fixesOff = off ? state.fixesOff + 1 : 0;
  const asked = fixesOff >= 2 || state.walk.source === "straight" ? askFrom(state.ask, fix) : null;
  return { state: { ...state, at: fix.at, fixesOff, ask: asked?.ask ?? state.ask }, effect: asked?.effect };
}

function onRouted(state: Following, event: Extract<LiveWalkEvent, { type: "routed" }>, to: LngLat): LiveWalkState {
  if (!state.ask?.open || state.ask.attempt !== event.attempt) return state;
  const ask = { ...state.ask, open: false };
  if (state.status === "walking") {
    // A straight line never replaces streets the reader already has.
    if (event.walk?.source !== "ors" && state.walk.source === "ors") return { ...state, ask };
    return { ...state, ask, fixesOff: 0, walk: event.walk ?? { source: "straight", coordinates: [state.at, to], steps: [] } };
  }
  if (state.status !== "finding" || !state.at) return { ...state, ask };
  return {
    status: "walking", at: state.at, ask, fixesOff: 0,
    walk: event.walk ?? { source: "straight", coordinates: [state.at, to], steps: [] },
  };
}

/** One walk to one pub. Refused and arrived are the end of it. */
export function transitionLiveWalk(state: LiveWalkState, event: LiveWalkEvent, to: LngLat): LiveWalkStep {
  if (state.status === "refused" || state.status === "arrived") return { state };
  switch (event.type) {
    case "fix": return onFix(state, event, to);
    case "unclear":
      return state.status === "finding" && !state.at ? { state: { status: "lost", ask: state.ask } } : { state };
    case "refused": return { state: { status: "refused" } };
    case "routed": return { state: onRouted(state, event, to) };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

export function liveWalkView(state: LiveWalkState, to: LngLat): LiveWalkView {
  switch (state.status) {
    case "finding":
    case "lost":
    case "refused":
    case "arrived": return { status: state.status };
    case "far": return { status: "far", km: state.km };
    case "walking": {
      const progress = walkProgress(state.walk.coordinates, state.walk.steps, state.at);
      const metresLeft = progress.metresLeft + doorStepsKm(progress.ahead, undefined, to) * 1000;
      return { status: "walking", estimate: state.walk.source === "straight", apart: endsApart(state.walk, to), ...progress, metresLeft };
    }
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}
