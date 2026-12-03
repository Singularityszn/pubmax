import { useEffect, useState } from "react";
import { discardBody } from "@/lib/responseBody";
import { WALK_ROUTE_CLIENT_TIMEOUT_MS, type WalkRouteResponse } from "@/lib/walkRoute";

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
    const controller = new AbortController();
    let retired = false;
    const timeout = window.setTimeout(() => controller.abort(), WALK_ROUTE_CLIENT_TIMEOUT_MS);
    fetch(`/api/walk-route?stops=${encodeURIComponent(stops)}`, {
      signal: controller.signal,
    }).then(async (response) => {
      if (response.ok) return await response.json() as WalkRouteResponse;
      discardBody(response);
      return null;
    }).catch(() => null).then((route) => {
      if (!retired) setResult((previous) => ({
        stops,
        route: previous?.stops === stops ? retainWalkingLegs(previous.route, route) : route,
      }));
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      retired = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [enabled, stops]);

  return result?.stops === stops ? result.route : undefined;
}
