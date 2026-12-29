// GET /api/business/pubs - the pubs the signed-in account runs, for PubMaxx for Business.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { changeStaff, myShifts, staffList } from "@/lib/businessStaff.server";
import { isBusinessAdmin } from "@/lib/businessReview.server";
import { readBusinessPubs } from "@/lib/businessPubs.server";
import { log } from "@/lib/log";
import { staffAction } from "@/lib/pubStaff";
import { staffNotReady } from "@/lib/pubStaffStore";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-pubs", 30, { read: true });
  if (!caller.ok) return caller.response;
  const team = new URL(request.url).searchParams.get("staff");
  try {
    if (team !== null) {
      const pub = await operatedPub(caller.accountId, team);
      if (!pub.ok) return pub.response;
      const members = await staffList(pub.venueId);
      const active = await operatedPub(caller.accountId, team);
      if (!active.ok) return active.response;
      if (active.venueId !== pub.venueId) return publicApiError("Check your pub again.", "STAFF_CHANGED", 409);
      return jsonNoStore({ members });
    }
    const [pubs, shifts] = await Promise.all([readBusinessPubs(caller.accountId), myShifts(caller.accountId)]);
    return jsonNoStore({ pubs, canReviewClaims: isBusinessAdmin(caller.accountId), ...(shifts.length ? { shifts } : {}) });
  } catch (error) {
    log("error", "business.pubs_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We could not load your pubs just now.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

export async function POST(request: Request) {
  const caller = await businessCaller(request, "business-staff", 20, { failClosed: true });
  if (!caller.ok) return caller.response;
  const raw = await boundedJson(request, 2048).catch(() => null);
  const body = (raw ?? {}) as Record<string, unknown>;
  const change = staffAction(body);
  if (!change || typeof body.venueId !== "string" || !body.venueId) {
    return publicApiError("Check the pub, handle and role.", "INVALID_REQUEST", 400);
  }
  let venueId = body.venueId;
  if (change.action === "invite" || change.action === "remove") {
    const pub = await operatedPub(caller.accountId, venueId);
    if (!pub.ok) return pub.response;
    venueId = pub.venueId;
  }
  try {
    return await changeStaff(venueId, caller.accountId, change)
      ? jsonNoStore({ saved: true })
      : publicApiError(change.action === "invite" ? "Check the handle and your staff list." : "That invitation or role is no longer available.", "STAFF_CHANGED", 409);
  } catch (error) {
    if (staffNotReady(error)) return publicApiError("Staff access is not ready yet.", "STAFF_NOT_READY", 503);
    return publicApiError("We could not save that change. Check your staff list.", "STORE_UNAVAILABLE", 503);
  }
}
