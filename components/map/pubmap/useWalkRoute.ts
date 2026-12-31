import { useEffect, useState } from "react";
import { discardBody } from "@/lib/responseBody";
import { WALK_ROUTE_CLIENT_TIMEOUT_MS, WALK_ROUTE_MAX_STOPS, type WalkRouteResponse } from "@/lib/walkRoute";

/**
 * The free router answers 40 new legs a minute for everyone. A missing leg is
 * asked for once more, after that minute has passed, and not by every reader at
 * the same moment.
 */
const ASK_AGAIN_MS = 65_000;
const ASK_AGAIN_SPREAD_MS = 20_000;

/** A leg past the routed stops never gets a street path, so it is not worth another question. */
function canStillArrive(route: WalkRouteResponse | null): boolean {
  return !route || route.legs.some((leg) => leg.source !== "ors" && leg.toIndex < WALK_ROUTE_MAX_STOPS);
}

function routedLegCount(route: WalkRouteResponse | null): number {
  return route?.legs.filter((leg) => leg.source === "ors").length ?? 0;
}

function retainWalkingLegs(previous: WalkRouteResponse | null, next: WalkRouteResponse | null): WalkRouteResponse | null {
  return !next || routedLegCount(next) < routedLegCount(previous) ? previous : next;
}

export function useWalkRoute(stops: string, enabled: boolean): WalkRouteResponse | null | undefined {
  const [result, setResult] = useState<{ stops: string; route: WalkRouteResponse | null }>();

  useEffect(() => {
    if (!enabled || !stops.includes(";")) return;
    let controller: AbortController;
    let retired = false;
    let timer: number | undefined;
    const ask = (again: boolean) => {
      controller = new AbortController();
      timer = window.setTimeout(() => controller.abort(), WALK_ROUTE_CLIENT_TIMEOUT_MS);
      fetch(`/api/walk-route?stops=${encodeURIComponent(stops)}`, {
        signal: controller.signal,
      }).then(async (response) => {
        if (response.ok) return await response.json() as WalkRouteResponse;
        discardBody(response);
        return null;
      }).catch(() => null).then((route) => {
        if (retired) return;
        window.clearTimeout(timer);
        setResult((previous) => ({
          stops,
          route: previous?.stops === stops ? retainWalkingLegs(previous.route, route) : route,
        }));
        if (!again && canStillArrive(route)) {
          timer = window.setTimeout(() => ask(true), ASK_AGAIN_MS + Math.random() * ASK_AGAIN_SPREAD_MS);
        }
      });
    };
    ask(false);
    return () => {
      retired = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, stops]);

  return result?.stops === stops ? result.route : undefined;
}
