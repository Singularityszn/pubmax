// The parts of a pub that its verified operator names, and whether each is
// free, held or full.
//   GET    ?venueId=                          -> 200 { status, areas }
//   POST   { venueId, name, seats }           -> 201 { area }
//   PATCH  { venueId, id, from, revision, to } -> 200 { area }
//   DELETE { venueId, id }                    -> 200 { removed }

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { operatorOutings } from "@/lib/outingTables.server";
import { log } from "@/lib/log";
import { tableFloor } from "@/lib/tableRequestsStore";
import { assertServerEnv } from "@/lib/serverEnv";
import { cleanVenueAreaName, isVenueAreaSeats, isVenueAreaState } from "@/lib/venueAreas";
import { venueAreasStore } from "@/lib/venueAreasStore";

assertServerEnv();

const AREA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Body = Record<string, unknown>;

function unavailable(error: unknown, message: string): Response {
  log("error", "business.areas_failed", { error: error instanceof Error ? error.message : String(error) });
  return publicApiError(message, "STORE_UNAVAILABLE", 503, { retryable: true });
}

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-areas-read", 60, { read: true });
  if (!caller.ok) return caller.response;
  const pub = await operatedPub(caller.accountId, new URL(request.url).searchParams.get("venueId"));
  if (!pub.ok) return pub.response;
  try {
    const read = await venueAreasStore().list(pub.venueId);
    const hosted = read.status === "ready" ? await operatorOutings(caller.accountId, pub.venueId) : undefined;
    const current = await operatedPub(caller.accountId, pub.venueId);
    if (!current.ok) return current.response;
    if (current.venueId !== pub.venueId) return publicApiError("Choose a pub.", "INVALID_REQUEST", 400);
    return jsonNoStore({ ...read, hosted });
  } catch (error) {
    return unavailable(error, "We could not load your areas just now.");
  }
}

async function change(request: Request, act: (venueId: string, body: Body, operator: string) => Promise<Response>): Promise<Response> {
  const caller = await businessCaller(request, "business-areas", 60);
  if (!caller.ok) return caller.response;
  let body: Body;
  try {
    body = (await boundedJson(request, 1024) ?? {}) as Body;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const pub = await operatedPub(caller.accountId, body.venueId);
  if (!pub.ok) return pub.response;
  try {
    return await act(pub.venueId, body, caller.accountId);
  } catch (error) {
    return unavailable(error, "That did not save. Try again.");
  }
}

export async function POST(request: Request): Promise<Response> {
  return change(request, async (venueId, body) => {
    const name = cleanVenueAreaName(body.name);
    const seats = body.seats ?? null;
    if (!name || !isVenueAreaSeats(seats)) return publicApiError("Give the area a name.", "INVALID_REQUEST", 400);
    const area = await venueAreasStore().add(venueId, name, seats);
    return area
      ? jsonNoStore({ area }, { status: 201 })
      : publicApiError("You have that area already, or your list is full.", "AREA_LIST_FULL", 409);
  });
}

export async function PATCH(request: Request): Promise<Response> {
  return change(request, async (venueId, { id, from, revision, to }) => {
    if (typeof id !== "string" || !AREA_ID.test(id) || !isVenueAreaState(from) || !isVenueAreaState(to) || from === to
      || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) {
      return publicApiError("Choose an area.", "INVALID_REQUEST", 400);
    }
    const area = await venueAreasStore().setState(venueId, id, from, revision, to);
    return area
      ? jsonNoStore({ area })
      : publicApiError("Somebody changed that area first.", "AREA_CHANGED", 409);
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return change(request, async (venueId, { id }, operator) => {
    if (typeof id !== "string" || !AREA_ID.test(id)) return publicApiError("Choose an area.", "INVALID_REQUEST", 400);
    const removed = await tableFloor.removeArea(venueId, operator, id);
    // A deployment can precede 0349. Never retry a refused deletion.
    if (removed !== null) return jsonNoStore({ removed });
    const current = await operatedPub(operator, venueId);
    if (!current.ok) return current.response;
    if (current.venueId !== venueId) return publicApiError("Choose a pub.", "INVALID_REQUEST", 400);
    return jsonNoStore({ removed: await venueAreasStore().remove(venueId, id) });
  });
}
