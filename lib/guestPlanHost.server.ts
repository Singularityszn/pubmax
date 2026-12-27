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
import { reserveRateLimit } from "@/lib/pintDrops";
import { guestBrowser } from "@/lib/planGuestReply.server";
import { planSaveAccount } from "@/lib/planInviteRsvpAccount.server";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
import { planIdempotencyDigest } from "@/lib/planStore";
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
  /** With no account, a new Plan keeps its place in both limits and this browser's id. A replay or a refusal gives the places back. */
  settle: (response: Response) => Promise<Response>;
};

/** The host of a new Plan. A sign-in that is present but not accepted is refused, never treated as no sign-in. */
export async function planSaveHost(request: Request): Promise<{ host: PlanSaveHost } | { response: Response }> {
  const saver = await planSaveAccount(request);
  if ("response" in saver) return (await verifyCallerAuth(request)).status === "absent" ? guestPlanHost(request) : saver;
  const { userId, displayName } = saver.account;
  return {
    host: {
      userId, displayName,
      idempotency: (idempotencyKey) => ({ idempotencyKey, idempotencyCreator: userId }),
      bodyToken: (memberToken) => memberToken,
      settle: async (response) => response,
    },
  };
}

async function guestPlanHost(request: Request): Promise<{ host: PlanSaveHost } | { response: Response }> {
  const browser = guestBrowser(request);
  const address = await reserveRateLimit(
    `plan-guest-create:address:${hashIp(clientIp(request))}`, GUEST_PLAN_ADDRESS_LIMIT, GUEST_PLAN_ADDRESS_WINDOW_MS,
  );
  const device = address && await reserveRateLimit(
    `plan-guest-create:device:${hashActor(`plan-guest:${browser.id}`)}`, GUEST_PLAN_DEVICE_LIMIT, GUEST_PLAN_DEVICE_WINDOW_MS,
  );
  if (!address || !device) {
    await address?.release();
    return { response: publicApiError("That's a lot of plans for one night. Sign in to save more.", "PLAN_GUEST_RATE_LIMITED", 429) };
  }
  return {
    host: {
      userId: null,
      displayName: GUEST_HOST_NAME,
      idempotency: (requestKey) => ({ idempotencyKey: planIdempotencyDigest("plan-guest-create", `${browser.id}:${requestKey}`) }),
      bodyToken: () => PLAN_HTTP_ONLY_SESSION,
      async settle(response) {
        const saved = response.status === 201;
        const body = saved ? await response.clone().json().catch(() => null) as { created?: unknown } | null : null;
        if (body?.created !== true) await Promise.all([address.release(), device.release()]);
        return saved ? browser.remember(response) : response;
      },
    },
  };
}
