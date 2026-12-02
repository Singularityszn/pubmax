import { useEffect, useState } from "react";
import { discardBody } from "@/lib/responseBody";
import type { WalkRouteResponse } from "@/lib/walkRoute";

function retainWalkingLegs(previous: WalkRouteResponse | null, next: WalkRouteResponse | null): WalkRouteResponse | null {
  if (!previous || next?.source === "ors") return next;
  if (!next || previous.source === "ors" || !next.legs.some((leg) => leg.source === "ors")) return previous;
  if (!previous.legs.some((leg) => leg.source === "ors")) return next;

  const retained = next.legs.map((leg, index) =>
    leg.source === "straight" && previous.legs[index]?.source === "ors");
  const legs = next.legs.map((leg, index) => retained[index] ? previous.legs[index]! : leg);
  return {
    source: legs.every((leg) => leg.source === "ors") ? "ors" : "straight",
    legs,
    line: {
      type: "FeatureCollection",
      features: next.line.features.map((feature, index) =>
        retained[index] ? previous.line.features[index]! : feature),
    },
  };
}

export function useWalkRoute(stops: string, enabled: boolean): WalkRouteResponse | null | undefined {
  const [result, setResult] = useState<{ stops: string; route: WalkRouteResponse | null }>();

  useEffect(() => {
    if (!enabled || !stops.includes(";")) return;
    const controller = new AbortController();
    let retired = false;
    const timeout = window.setTimeout(() => controller.abort(), 8_000);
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
