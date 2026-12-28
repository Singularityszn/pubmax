import "server-only";

// Server-only by construction: it imports planStore, so it can never end up in
// a client bundle.

import { guestHostAsYou } from "@/lib/guestPlan";
import type { PlanState } from "@/lib/plan";
import {
  buildPlanPrivacyPreview,
  memberProjection,
  type PlanVisibilityProjection,
} from "@/lib/planPrivacy";
import { planSeatToken, type ACCOUNTLESS_SEAT_ROUTES } from "@/lib/planSeatAccount.server";
import { planMemberSeatResult } from "@/lib/planStore";
import type { VibeTally } from "@/lib/vibeTally";

/**
 * Sole server seam that decides whether a request may receive the full Plan
 * state or only the anonymous preview (§4.10). A CAPABILITY IS THE WHOLE
 * QUESTION, and there is no second one: the member projection used to sit
 * behind a rollout switch as well, and a deployment without it answered the
 * preview to every reader, so a host who had just locked a plan read "You've
 * been invited" on their own plan, a joined guest never saw the route and the
 * host never saw who joined (D01, core-loop battle test, 5 Sep 2026).
 *
 * It still fails CLOSED. The member projection is returned only when the
 * request carries a capability that resolves to an active host/guest identity;
 * no capability, a missing, expired, revoked or wrong-plan identity, a
 * claimed seat without its own signed-in account, or a seat with no account on
 * a route that names no read for it each degrade to the preview
 * (lib/planSeatAccount.server.ts). A seat or account check that could not run
 * answers its retryable 503 with no member data, so a member is not told the
 * Plan is private. The privacy-safe preview therefore has
 * no switch either: nothing can turn it off for a stranger, and nothing can
 * turn a member into one.
 */

type SeatLookup = typeof planMemberSeatResult;

export type ResolvePlanProjectionInput = {
  request: Request;
  planId: string;
  state: PlanState;
  vibeTally?: VibeTally | null;
  /** The read this route gives a seat with no account. Default: that seat gets the preview. */
  accountless?: keyof typeof ACCOUNTLESS_SEAT_ROUTES;
  /** Test seam only; defaults to the real store lookup. */
  seatLookup?: SeatLookup;
};

export async function resolvePlanProjection({
  request,
  planId,
  state,
  vibeTally = null,
  accountless,
  seatLookup = planMemberSeatResult,
}: ResolvePlanProjectionInput): Promise<PlanVisibilityProjection | { response: Response }> {
  const preview = () => buildPlanPrivacyPreview(state, vibeTally);

  try {
    const seat = await planSeatToken(request, planId, undefined, { read: true, accountless, seatLookup });
    if ("response" in seat) return seat;
    return seat.identity ? memberProjection(guestHostAsYou(state, seat.identity.memberId)) : preview();
  } catch {
    // Any lookup failure is treated as unauthenticated — never leak on error.
    return preview();
  }
}
