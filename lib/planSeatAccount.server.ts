import "server-only";

// A Plan seat that an account claimed acts only for that account. The seat
// cookie lasts 30 days and is shared by everyone on one device, so it proves
// the device and never the person. An unclaimed seat, such as the host of a
// Plan saved with no account, still acts for whoever holds its capability.

import { publicApiError } from "@/lib/apiError";
import { verifyCallerAuth } from "@/lib/authServer";
import { PLAN_SEAT_HEADER } from "@/lib/planSessionCapability";
import { planMemberCapability } from "@/lib/planMemberCapability";
import { planMemberSeatResult, type PlanMemberIdentity } from "@/lib/planStore";

function planSignInRequiredResponse(): Response {
  return publicApiError("Sign in again to use this Plan.", "PLAN_SIGN_IN_REQUIRED", 401);
}

function planSeatUnavailableResponse(): Response {
  return publicApiError("Plan session temporarily unavailable.", "PLAN_SESSION_UNAVAILABLE", 503, { retryable: true });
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
  if (!lookup.seat) return { token, identity: null };
  const { userId, identity } = lookup.seat;
  if (!userId) return { token, identity };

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
