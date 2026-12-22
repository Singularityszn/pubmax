// GET /api/last-merseyrail?lat=..&lng=..  →  LastRideResult (Merseyrail)

import { runLastRideRoute } from "@/lib/lastRideRoute";
import { merseyrail } from "@/lib/merseyrail";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  return runLastRideRoute({
    request,
    rateLimitKey: "last-merseyrail",
    cityPackSegment: "liverpool",
    nearestStation: merseyrail.nearestStation,
    computeLastRide: merseyrail.computeLastRide,
    provenance: merseyrail.provenance,
    provider: merseyrail.provider,
    modeLabel: merseyrail.modeLabel,
    stationErrorFallback: "Couldn't resolve a Merseyrail stop nearby.",
    catchErrorMessage: "Couldn't check Merseyrail just now. Check before you head out.",
  });
}
