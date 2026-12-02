import { useEffect, useState } from "react";
import { discardBody } from "@/lib/responseBody";
import type { WalkRouteResponse } from "@/lib/walkRoute";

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
      if (!retired) setResult((previous) => route === null && previous?.stops === stops
        ? previous : { stops, route });
    }).finally(() => window.clearTimeout(timeout));
    return () => {
      retired = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [enabled, stops]);

  return result?.stops === stops ? result.route : undefined;
}
