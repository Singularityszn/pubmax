import "server-only";

import { publicApiError } from "@/lib/apiError";
import {
  GUEST_HOST_NAME,
  GUEST_PLAN_ADDRESS_DAY_LIMIT,
  GUEST_PLAN_ADDRESS_DAY_WINDOW_MS,
  GUEST_PLAN_ADDRESS_LIMIT,
  GUEST_PLAN_ADDRESS_WINDOW_MS,
  GUEST_PLAN_DEVICE_LIMIT,
  GUEST_PLAN_DEVICE_WINDOW_MS,
  GUEST_PLAN_SITE_LIMIT,
  GUEST_PLAN_SITE_WINDOW_MS,
} from "@/lib/guestPlan";
import { verifyCallerAuth } from "@/lib/authServer";
import { isCrossSiteRequest } from "@/lib/crossSiteRequest";
import { hasNoOwner } from "@/lib/guestPlanExpiry.server";
import { reserveRateLimit, type RateLimitReservation } from "@/lib/pintDrops";
import { guestBrowser, readGuestId } from "@/lib/planGuestReply.server";
import { planSaveAccount } from "@/lib/planInviteRsvpAccount.server";
import { planSignInRequiredResponse } from "@/lib/planSeatAccount.server";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
import { planIdempotencyDigest, planIdempotentUuid, planStore } from "@/lib/planStore";
import { clientIp, hashActor, hashIp } from "@/lib/supabase";

function guestSaveKey(browserId: string, requestKey: string): string {
  return planIdempotencyDigest("plan-guest-create", `${browserId}:${requestKey}`);
}

/** Who saves a Plan: an account with a handle, or nobody when the request carries no sign-in at all. */
export type PlanSaveHost = {
  /** Null for a Plan saved with no account. Its host seat then waits for the first sign-in in this browser. */
  userId: string | null;
  displayName: string;
  /**
   * What the store keeps for a request key. With no account the key mixes in this
   * browser's cookie id, which scripts cannot read, so the same request key sent
   * from another browser makes another Plan and never hands out this one's host seat.
   */
  idempotency: (requestKey: string) => { idempotencyKey: string; idempotencyCreator?: string };
  /** An earlier save in this browser can be replayed only if this account already owns it. */
  guestReplayKey?: (requestKey: string) => string;
  /** The seat's secret as the response body carries it. With no account that is a placeholder: the secret stays in its cookie. */
  bodyToken: (memberToken: string) => string;
  /**
   * With no account, a new Plan needs a place in every limit, and a full limit refuses it.
   * A request key this browser has already saved makes no Plan, so it needs no place.
   */
  refusal: (requestKey: string) => Promise<Response | null>;
  /**
   * With no account, a new Plan keeps its places and this browser's id. A replay or a refused save gives the places back,
   * and a replay of a Plan that an account has since taken is refused: that Plan answers only its account.
   */
  settle: (response: Response) => Promise<Response>;
};

/** The host of a new Plan. A sign-in that is present but not accepted is refused, never treated as no sign-in. */
export async function planSaveHost(request: Request): Promise<{ host: PlanSaveHost } | { response: Response }> {
  const saver = await planSaveAccount(request);
  if ("response" in saver) {
    if ((await verifyCallerAuth(request)).status !== "absent") return saver;
    // No account stands behind this save, so another site must not be able to send it from a visitor's browser.
    return isCrossSiteRequest(request) ? { response: publicApiError("Request origin is not allowed.", "FORBIDDEN", 403) } : { host: guestPlanHost(request) };
  }
  const { userId, displayName } = saver.account;
  const browserId = readGuestId(request);
  return {
    host: {
      userId, displayName,
      idempotency: (idempotencyKey) => ({ idempotencyKey, idempotencyCreator: userId }),
      guestReplayKey: browserId ? (key) => guestSaveKey(browserId, key) : undefined,
      bodyToken: (memberToken) => memberToken,
      refusal: async () => null,
      settle: async (response) => response,
    },
  };
}

function guestPlanHost(request: Request): PlanSaveHost {
  const browser = guestBrowser(request);
  const storeKey = (requestKey: string) => guestSaveKey(browser.id, requestKey);
  const places: RateLimitReservation[] = [];
  return {
    userId: null,
    displayName: GUEST_HOST_NAME,
    idempotency: (requestKey) => ({ idempotencyKey: storeKey(requestKey) }),
    bodyToken: () => PLAN_HTTP_ONLY_SESSION,
    async refusal(requestKey) {
      // The person's own limits come first, so one busy browser spends none of the places everyone shares.
      const address = hashIp(clientIp(request));
      const limits: [key: string, limit: number, windowMs: number][] = [
        [`plan-guest-create:address:${address}`, GUEST_PLAN_ADDRESS_LIMIT, GUEST_PLAN_ADDRESS_WINDOW_MS],
        [`plan-guest-create:address-day:${address}`, GUEST_PLAN_ADDRESS_DAY_LIMIT, GUEST_PLAN_ADDRESS_DAY_WINDOW_MS],
        [`plan-guest-create:device:${hashActor(`plan-guest:${browser.id}`)}`, GUEST_PLAN_DEVICE_LIMIT, GUEST_PLAN_DEVICE_WINDOW_MS],
        ["plan-guest-create:site", GUEST_PLAN_SITE_LIMIT, GUEST_PLAN_SITE_WINDOW_MS],
      ];
      for (const limit of limits) {
        const place = await reserveRateLimit(...limit);
        if (!place) break;
        places.push(place);
      }
      if (places.length === limits.length) return null;
      const siteFull = places.length === limits.length - 1;
      await Promise.all(places.splice(0).map((place) => place.release()));
      // The store makes a Plan's id from its key, so a Plan at that id means this save is a replay.
      if (await planStore().get(planIdempotentUuid("plan-create-id", storeKey(requestKey)))) return null;
      return publicApiError(
        siteFull ? "Too many plans saved with no account today. Sign in to save yours." : "That's a lot of plans for one night. Sign in to save more.",
        "PLAN_GUEST_RATE_LIMITED",
        429,
      );
    },
    async settle(response) {
      const saved = response.status === 201;
      const body = saved ? await response.clone().json().catch(() => null) as { created?: unknown; plan?: { plan?: { id?: string } } } | null : null;
      if (body?.created !== true) await Promise.all(places.map((place) => place.release()));
      if (!saved) return response;
      // A replay hands out the Plan and its seat again. Once an account took the Plan, this browser's id no longer earns that.
      const free = body?.created === true || await hasNoOwner(String(body?.plan?.plan?.id)).catch(() => null);
      if (free === null) return publicApiError("We couldn't create the plan. Try again.", "PLAN_CREATE_UNAVAILABLE", 503, { retryable: true });
      return free ? browser.remember(response) : planSignInRequiredResponse();
    },
  };
}
