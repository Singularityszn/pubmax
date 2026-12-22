// GET /api/last-tram?lat=..&lng=..  →  LastRideResult (Metrolink)

import { runLastRideRoute } from "@/lib/lastRideRoute";
import { metrolink } from "@/lib/metrolink";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  return runLastRideRoute({
    request,
    rateLimitKey: "last-tram",
    cityPackSegment: "manchester",
    nearestStation: metrolink.nearestStation,
    computeLastRide: metrolink.computeLastRide,
    provenance: metrolink.provenance,
    provider: metrolink.provider,
    modeLabel: metrolink.modeLabel,
    stationErrorFallback: "Couldn't resolve a Metrolink stop nearby.",
    catchErrorMessage: "Couldn't check Metrolink just now. Check before you head out.",
  });
}
