import "server-only";

// A Plan seat that an account claimed acts only for that account. The seat
// cookie lasts 30 days and is shared by everyone on one device, so it proves
// the device and never the person. A seat with no account, such as the host of
// a Plan saved with no account, acts for whoever holds its capability, so it
// does only what ACCOUNTLESS_SEAT_ROUTES names, reads included.

import { publicApiError } from "@/lib/apiError";
import { verifyCallerAuth } from "@/lib/authServer";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { isCrossSiteRequest } from "@/lib/crossSiteRequest";
import { isUnderGuestPlanRule } from "@/lib/guestPlanNight";
import { PLAN_SEAT_HEADER } from "@/lib/planSessionCapability";
import { planMemberCapability } from "@/lib/planMemberCapability";
import { planMemberSeatResult, planStateResult, type PlanMemberIdentity } from "@/lib/planStore";

export function planSignInRequiredResponse(): Response {
  return publicApiError("Sign in again to use this Plan.", "PLAN_SIGN_IN_REQUIRED", 401);
}

/**
 * Everything a seat with no account may do, by the route that does it: read its
 * own Plan and seat, change the Plan, and make a new link. A route that is not
 * here answers that seat's read as it answers a stranger and refuses its write,
 * and so does a route added later. Nothing here tells that seat about the crew
 * beyond the names, statuses and usual drinks on the Plan itself.
 */
export const ACCOUNTLESS_SEAT_ROUTES = {
  "plan-read": "GET /api/plans/[id]",
  "session-read": "GET /api/plans/[id]/session",
  "session-exchange": "POST /api/plans/[id]/session",
  "getin-read": "GET /api/plans/[id]/getin",
  "presentation-read": "GET /api/plans/[id]/presentation",
  "plan-edit": "PATCH /api/plans/[id]",
  "invite-rotate": "POST /api/plans/[id]/invite-rotate",
} as const;

function planAccountRequiredResponse(): Response {
  return publicApiError("Save this plan to your account first.", "PLAN_ACCOUNT_REQUIRED", 401);
}

function planSeatUnavailableResponse(): Response {
  return publicApiError("Plans aren't working right now. Try again.", "PLAN_SESSION_UNAVAILABLE", 503, { retryable: true });
}

/** Names no seat, so a store answers a refused seat exactly as a wrong capability. */
const REFUSED_SEAT = "refused-plan-seat";

type PlanSeatTokenOptions = {
  /** A verified account from the route's own bearer. Default: verify account-bound writes here. */
  account?: string | null;
  /** A capability the route read itself. Default: `planMemberCapability`. */
  token?: string;
  /** A read answers a signed-out seat holder as it answers a stranger. */
  read?: boolean | "exchange";
  /** What this route does for a seat with no account. Default: that seat gets nothing here. */
  accountless?: keyof typeof ACCOUNTLESS_SEAT_ROUTES;
  seatLookup?: typeof planMemberSeatResult;
};

/**
 * The seat capability a Plan route may hand its store, or the answer it sends
 * instead. A capability that names no seat passes through unchanged, and a
 * refused seat is swapped for one that names no seat, so the store answers
 * both exactly as it answers a wrong capability today.
 */
export async function planSeatToken(
  request: Request,
  planId: string,
  bodyToken: unknown,
  options: PlanSeatTokenOptions = {},
): Promise<{ token: string | undefined; identity: PlanMemberIdentity | null } | { response: Response }> {
  const token = "token" in options ? options.token : planMemberCapability(request, bodyToken);
  if (!token) return { token, identity: null };
  const lookup = await (options.seatLookup ?? planMemberSeatResult)(planId, token);
  if (!lookup.ok) return { response: planSeatUnavailableResponse() };
  // A seat on a Plan past its life names no seat, whichever store reads the capability next.
  if (!lookup.seat) return { token: lookup.expired ? REFUSED_SEAT : token, identity: null };
  const { userId, identity } = lookup.seat;
  if (!userId) {
    if (!options.accountless) return options.read ? { token: REFUSED_SEAT, identity: null } : { response: planAccountRequiredResponse() };
    // The seat cookie is the whole proof here, so a write that another site started is refused with the rest.
    return options.read || !isCrossSiteRequest(request) ? { token, identity } : { response: planAccountRequiredResponse() };
  }

  let account: string | null;
  if ("account" in options) {
    account = options.account ?? null;
  } else if (options.read && !request.headers.has(PLAN_SEAT_HEADER)) {
    account = null;
  } else {
    const auth = await verifyCallerAuth(request);
    if (auth?.status === "unavailable") return { response: planSeatUnavailableResponse() };
    account = auth?.status === "verified" ? auth.identity.id : null;
  }
  if (!account && options.read !== true) return { response: planSignInRequiredResponse() };
  return account === userId ? { token, identity } : { token: REFUSED_SEAT, identity: null };
}

/**
 * Whether an account may take this seat now. Everyone on one browser sends the
 * same seat cookie, so the cookie proves the browser and never who asked. The
 * host seat of a Plan saved with no account carries the Plan with it, so it
 * goes to an account only when the request names that Plan as the one to keep,
 * and the app names it only at its person's own ask. Null: the check could not run.
 * "too-large": the request body is past the size limit, so it was not read.
 */
export async function planClaimAsked(request: Request, planId: string, token: string): Promise<boolean | "too-large" | null> {
  const lookup = await planMemberSeatResult(planId, token);
  if (!lookup.ok) return null;
  if (!lookup.seat || lookup.seat.userId || lookup.seat.identity.role !== "host") return true;
  const read = await planStateResult(planId);
  if (!read.ok) return null;
  if (!read.plan || !isUnderGuestPlanRule(read.plan.plan)) return true;
  try {
    return (await boundedJson(request) as { keep?: unknown } | null)?.keep === planId;
  } catch (error) {
    // A body that is not JSON names no Plan.
    return error instanceof RequestBodyTooLargeError ? "too-large" : false;
  }
}
