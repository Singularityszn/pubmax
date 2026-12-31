import { useEffect, useState } from "react";
import { discardBody } from "@/lib/responseBody";
import { WALK_ROUTE_CLIENT_TIMEOUT_MS, type WalkRouteResponse } from "@/lib/walkRoute";

/** The free router answers 40 new legs a minute for everyone, so a missing leg is asked for again. */
const ASK_AGAIN_MS = [20_000, 65_000];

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
    const ask = (attempt: number) => {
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
        const wait = ASK_AGAIN_MS[attempt];
        if (route?.source !== "ors" && wait) timer = window.setTimeout(() => ask(attempt + 1), wait);
      });
    };
    ask(0);
    return () => {
      retired = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, stops]);

  return result?.stops === stops ? result.route : undefined;
}
