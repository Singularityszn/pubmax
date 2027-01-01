import { publicApiError } from "@/lib/apiError";
import { jsonCached, jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, requireJsonObject } from "@/lib/boundedRequest.server";
import { haversineKm } from "@/lib/haversine";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import {
  isValidLngLat,
  parseStops,
  routeSource,
  VIEWER_WALK_MAX_KM,
  WALK_ROUTE_RATE_LIMIT,
  WALK_ROUTE_RATE_WINDOW_MS,
  WALK_ROUTE_SERVER_DEADLINE_MS,
} from "@/lib/walkRoute";
import { legDistances, legsToLineString } from "@/lib/walkRouteDraw";
import { resolveViewerWalk, resolveWalkLegs } from "@/lib/walkRouteService";

assertServerEnv();

export const runtime = "nodejs";

const routingDeadline = (request: Request) =>
  AbortSignal.any([request.signal, AbortSignal.timeout(WALK_ROUTE_SERVER_DEADLINE_MS)]);

function isWalkRouteLimited(request: Request): Promise<boolean> {
  const key = `walk-route:${hashIp(clientIp(request))}`;
  return isLimited(key, key, WALK_ROUTE_RATE_LIMIT, WALK_ROUTE_RATE_WINDOW_MS);
}

const tooManyWalks = () => publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });

// GET /api/walk-route?stops=lng,lat;lng,lat;...
//
// NO VIEWER POSITION IN THIS URL. Every caller builds `stops` from venue or
// meeting-point coordinates, which are public map data, so an answer whose
// every leg is `ors` may sit at the edge, keyed on the full URL. A walk that
// starts where the reader stands uses POST below. A `straight` answer
// stays no-store so a later request can upgrade it to a routed line.
export async function GET(request: Request): Promise<Response> {
  const signal = routingDeadline(request);
  if (await isWalkRouteLimited(request)) return tooManyWalks();
  const url = new URL(request.url);
  const stops = parseStops(url.searchParams.get("stops"));
  const legs = await resolveWalkLegs(stops, signal);
  const source = routeSource(legs);
  const body = { line: legsToLineString(legs, stops), source, legs: legDistances(legs, stops) };
  return source === "ors" ? jsonCached(body) : jsonNoStore(body);
}

// POST /api/walk-route { from: [lng, lat], to: [lng, lat] }
//
// The reader's own start. It stays in the body, is never logged or cached, and
// every answer is no-store.
export async function POST(request: Request): Promise<Response> {
  const signal = routingDeadline(request);
  if (await isWalkRouteLimited(request)) return tooManyWalks();
  let from: unknown;
  let to: unknown;
  try {
    ({ from, to } = requireJsonObject(await boundedJson(request, 1024)));
  } catch {
    return publicApiError("Add a start and an end.", "INVALID_REQUEST", 400);
  }
  if (!isValidLngLat(from) || !isValidLngLat(to) || haversineKm(from, to) > VIEWER_WALK_MAX_KM) {
    return publicApiError("Add a start and an end within walking distance.", "INVALID_REQUEST", 400);
  }
  return jsonNoStore(await resolveViewerWalk(from, to, signal));
}
