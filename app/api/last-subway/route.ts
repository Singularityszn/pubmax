// GET /api/last-subway?lat=..&lng=..  →  LastRideResult (SPT Subway)

import { runLastRideRoute } from "@/lib/lastRideRoute";
import { sptSubway } from "@/lib/sptSubway";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  return runLastRideRoute({
    request,
    rateLimitKey: "last-subway",
    cityPackSegment: "glasgow",
    nearestStation: sptSubway.nearestStation,
    computeLastRide: sptSubway.computeLastRide,
    provenance: sptSubway.provenance,
    provider: sptSubway.provider,
    modeLabel: sptSubway.modeLabel,
    stationErrorFallback: "Couldn't resolve a Subway stop nearby.",
    catchErrorMessage: "Couldn't check the Subway just now. Check before you head out.",
  });
}
