import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import {
  legDistances,
  legsToLineString,
  parseStops,
  routeSource,
  WALK_ROUTE_MAX_STOPS,
  WALK_ROUTE_RATE_LIMIT,
  WALK_ROUTE_RATE_WINDOW_MS,
  WALK_ROUTE_SERVER_DEADLINE_MS,
} from "@/lib/walkRoute";
import { resolveWalkLegs } from "@/lib/walkRouteService";

assertServerEnv();

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(WALK_ROUTE_SERVER_DEADLINE_MS)]);
  const limiterKey = `walk-route:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, WALK_ROUTE_RATE_LIMIT, WALK_ROUTE_RATE_WINDOW_MS)) {
    return publicApiError("Too many requests.", "RATE_LIMITED", 429, { retryable: true });
  }
  const url = new URL(request.url);
  const stops = parseStops(url.searchParams.get("stops")).slice(0, WALK_ROUTE_MAX_STOPS);
  const legs = await resolveWalkLegs(stops, signal);
  return jsonNoStore({
    line: legsToLineString(legs),
    source: routeSource(legs),
    legs: legDistances(legs),
  });
}
