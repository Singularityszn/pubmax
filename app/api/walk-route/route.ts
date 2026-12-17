import { publicApiError } from "@/lib/apiError";
import { jsonCached, jsonNoStore } from "@/lib/apiResponses";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import {
  legDistances,
  legsToLineString,
  parseStops,
  routeSource,
  WALK_ROUTE_RATE_LIMIT,
  WALK_ROUTE_RATE_WINDOW_MS,
  WALK_ROUTE_SERVER_DEADLINE_MS,
} from "@/lib/walkRoute";
import { resolveWalkLegs } from "@/lib/walkRouteService";

assertServerEnv();

export const runtime = "nodejs";

// GET /api/walk-route?stops=lng,lat;lng,lat;...
//
// NO VIEWER POSITION IN THIS URL. Every caller builds `stops` from venue or
// meeting-point coordinates, which are public map data, so an answer whose
// every leg is `ors` may sit at the edge, keyed on the full URL. A walk that
// starts where the reader stands must never come here. It needs its own
// no-store lane, as /api/citymcp/journey keeps on POST. A `straight` answer
// stays no-store so a later request can upgrade it to a routed line.
export async function GET(request: Request): Promise<Response> {
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(WALK_ROUTE_SERVER_DEADLINE_MS)]);
  const limiterKey = `walk-route:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, WALK_ROUTE_RATE_LIMIT, WALK_ROUTE_RATE_WINDOW_MS)) {
    return publicApiError("Too many requests.", "RATE_LIMITED", 429, { retryable: true });
  }
  const url = new URL(request.url);
  const stops = parseStops(url.searchParams.get("stops"));
  const legs = await resolveWalkLegs(stops, signal);
  const source = routeSource(legs);
  const body = { line: legsToLineString(legs), source, legs: legDistances(legs) };
  return source === "ors" ? jsonCached(body) : jsonNoStore(body);
}
