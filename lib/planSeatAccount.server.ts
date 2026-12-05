import "server-only";

// A Plan seat that an account claimed acts only for that account. The seat
// cookie lasts 30 days and is shared by everyone on one device, so it proves
// the device and never the person. An unclaimed seat, from before a Plan
// needed an account, still acts for whoever holds its capability.
//
// Where the Authorization header carries the seat capability, the account is
// the ambient read credential that /api/auth/session mints. It only narrows
// what the cookie already grants, so it never widens a write.

import { publicApiError } from "@/lib/apiError";
import { authReadCredentialFromHeader, verifyAuthReadCredential } from "@/lib/authReadCredential.server";
import { planMemberCapability } from "@/lib/planMemberCapability";
import { planMemberSeatResult, type PlanMemberIdentity } from "@/lib/planStore";

export type PlanSeatCheck =
  | { status: "seat"; token: string; identity: PlanMemberIdentity }
  /** No capability, or one that names no live seat. */
  | { status: "none" }
  | { status: "other_account" }
  /** The seat has an account and the request carries none. */
  | { status: "sign_in" }
  | { status: "unavailable" };

type SeatLookup = typeof planMemberSeatResult;

export async function checkPlanSeat(
  planId: string,
  token: string | undefined,
  account: string | null,
  lookup: SeatLookup = planMemberSeatResult,
): Promise<PlanSeatCheck> {
  if (!token) return { status: "none" };
  const read = await lookup(planId, token);
  if (!read.ok) return { status: "unavailable" };
  if (!read.seat) return { status: "none" };
  if (read.seat.userId && !account) return { status: "sign_in" };
  if (read.seat.userId && read.seat.userId !== account) return { status: "other_account" };
  return { status: "seat", token, identity: read.seat.identity };
}

/** The account a request speaks for when its Authorization header carries the seat. */
export function planRequestAccount(request: Request): string | null {
  return verifyAuthReadCredential(authReadCredentialFromHeader(request.headers.get("cookie")));
}

export function planSignInRequiredResponse(): Response {
  return publicApiError("Sign in again to use this Plan.", "PLAN_SIGN_IN_REQUIRED", 401);
}

export function planSeatUnavailableResponse(): Response {
  return publicApiError("Plan session temporarily unavailable.", "PLAN_SESSION_UNAVAILABLE", 503, { retryable: true });
}

/** Names no seat, so a store answers a refused seat exactly as a wrong capability. */
const REFUSED_SEAT = "refused-plan-seat";

type PlanSeatTokenOptions = {
  /** A verified account from the route's own bearer. Default: the read credential. */
  account?: string | null;
  /** A capability the route read itself. Default: `planMemberCapability`. */
  token?: string;
  /** A read answers a signed-out seat holder as it answers a stranger. */
  read?: boolean;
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
  const account = "account" in options ? options.account ?? null : planRequestAccount(request);
  const check = await checkPlanSeat(planId, token, account);
  if (check.status === "unavailable") return { response: planSeatUnavailableResponse() };
  if (check.status === "sign_in" && !options.read) return { response: planSignInRequiredResponse() };
  if (check.status === "seat") return { token: check.token, identity: check.identity };
  return { token: check.status === "none" ? token : REFUSED_SEAT, identity: null };
}
