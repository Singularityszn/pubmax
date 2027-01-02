// GET /api/business/pubs - the pubs the signed-in account runs, for PubMaxx for Business.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { changeStaff, myShifts, staffList, type InviteProblem } from "@/lib/businessStaff.server";
import { isBusinessAdmin } from "@/lib/businessReview.server";
import { readBusinessPubs } from "@/lib/businessPubs.server";
import { log } from "@/lib/log";
import { staffAction } from "@/lib/pubStaff";
import { staffNotReady } from "@/lib/pubStaffStore";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

const INVITE_PROBLEMS: Record<InviteProblem, string> = {
  self: "That’s you. Invite someone else.",
  listed: "They’re already on your staff list.",
  operator: "They already run this pub, so they don’t need an invitation.",
  unknown: "We can’t find anyone to invite with that handle. Check the spelling with them.",
};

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
    return publicApiError("We couldn't load your pubs. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

export async function POST(request: Request) {
  const caller = await businessCaller(request, "business-staff", 20, { failClosed: true });
  if (!caller.ok) return caller.response;
  const raw = await boundedJson(request, 2048).catch(() => null);
  const body = (raw ?? {}) as Record<string, unknown>;
  const change = staffAction(body);
  if (!change && body.action === "invite" && typeof body.handle === "string") {
    return publicApiError("A handle has only letters, numbers and _, and up to 30 of them.", "INVALID_HANDLE", 400);
  }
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
    const answer = await changeStaff(venueId, caller.accountId, change);
    if (typeof answer === "string") return publicApiError(INVITE_PROBLEMS[answer], "STAFF_CHANGED", 409);
    return answer
      ? jsonNoStore({ saved: true })
      : publicApiError(change.action === "invite" ? "We couldn’t invite them. Check your staff list." : "That invitation or role is no longer available.", "STAFF_CHANGED", 409);
  } catch (error) {
    if (staffNotReady(error)) return publicApiError("Staff access is not ready yet.", "STAFF_NOT_READY", 503);
    return publicApiError("We couldn't save that change. Check your staff list.", "STORE_UNAVAILABLE", 503);
  }
}
