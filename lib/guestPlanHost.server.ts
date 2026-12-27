import "server-only";

import { publicApiError } from "@/lib/apiError";
import {
  GUEST_HOST_NAME,
  GUEST_PLAN_ADDRESS_LIMIT,
  GUEST_PLAN_ADDRESS_WINDOW_MS,
  GUEST_PLAN_DEVICE_LIMIT,
  GUEST_PLAN_DEVICE_WINDOW_MS,
} from "@/lib/guestPlan";
import { verifyCallerAuth } from "@/lib/authServer";
import { reserveRateLimit, type RateLimitReservation } from "@/lib/pintDrops";
import { guestBrowser } from "@/lib/planGuestReply.server";
import { planSaveAccount } from "@/lib/planInviteRsvpAccount.server";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
import { planIdempotencyDigest, planIdempotentUuid, planStore } from "@/lib/planStore";
import { clientIp, hashActor, hashIp } from "@/lib/supabase";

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
  /** The seat's secret as the response body carries it. With no account that is a placeholder: the secret stays in its cookie. */
  bodyToken: (memberToken: string) => string;
  /**
   * With no account, a new Plan needs a place in both limits, and a full limit refuses it.
   * A request key this browser has already saved makes no Plan, so it needs no place.
   */
  refusal: (requestKey: string) => Promise<Response | null>;
  /** With no account, a new Plan keeps its places and this browser's id. A replay or a refused save gives the places back. */
  settle: (response: Response) => Promise<Response>;
};

/** The host of a new Plan. A sign-in that is present but not accepted is refused, never treated as no sign-in. */
export async function planSaveHost(request: Request): Promise<{ host: PlanSaveHost } | { response: Response }> {
  const saver = await planSaveAccount(request);
  if ("response" in saver) return (await verifyCallerAuth(request)).status === "absent" ? { host: guestPlanHost(request) } : saver;
  const { userId, displayName } = saver.account;
  return {
    host: {
      userId, displayName,
      idempotency: (idempotencyKey) => ({ idempotencyKey, idempotencyCreator: userId }),
      bodyToken: (memberToken) => memberToken,
      refusal: async () => null,
      settle: async (response) => response,
    },
  };
}

function guestPlanHost(request: Request): PlanSaveHost {
  const browser = guestBrowser(request);
  const storeKey = (requestKey: string) => planIdempotencyDigest("plan-guest-create", `${browser.id}:${requestKey}`);
  let places: RateLimitReservation[] = [];
  return {
    userId: null,
    displayName: GUEST_HOST_NAME,
    idempotency: (requestKey) => ({ idempotencyKey: storeKey(requestKey) }),
    bodyToken: () => PLAN_HTTP_ONLY_SESSION,
    async refusal(requestKey) {
      const address = await reserveRateLimit(
        `plan-guest-create:address:${hashIp(clientIp(request))}`, GUEST_PLAN_ADDRESS_LIMIT, GUEST_PLAN_ADDRESS_WINDOW_MS,
      );
      const device = address && await reserveRateLimit(
        `plan-guest-create:device:${hashActor(`plan-guest:${browser.id}`)}`, GUEST_PLAN_DEVICE_LIMIT, GUEST_PLAN_DEVICE_WINDOW_MS,
      );
      if (address && device) {
        places = [address, device];
        return null;
      }
      await address?.release();
      // The store makes a Plan's id from its key, so a Plan at that id means this save is a replay.
      return await planStore().get(planIdempotentUuid("plan-create-id", storeKey(requestKey)))
        ? null
        : publicApiError("That's a lot of plans for one night. Sign in to save more.", "PLAN_GUEST_RATE_LIMITED", 429);
    },
    async settle(response) {
      const saved = response.status === 201;
      const body = saved ? await response.clone().json().catch(() => null) as { created?: unknown } | null : null;
      if (body?.created !== true) await Promise.all(places.map((place) => place.release()));
      return saved ? browser.remember(response) : response;
    },
  };
}
