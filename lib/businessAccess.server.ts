import "server-only";

import { publicApiError } from "@/lib/apiError";
import { callerAuthIdentity } from "@/lib/authServer";
import { isLimited } from "@/lib/pintDrops";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";
import { resolveWritableVenueId } from "@/lib/venueWriteTarget.server";

const VENUE_ID_MAX = 120;

export type Refused = { ok: false; response: Response };

/** The signed-in account, inside its budget for one business action. */
export async function businessCaller(
  request: Request,
  action: string,
  limit: number,
  options: { read?: boolean; failClosed?: boolean } = {},
): Promise<{ ok: true; accountId: string } | Refused> {
  const identity = await callerAuthIdentity(request, { fresh: true });
  if (!identity) return { ok: false, response: publicApiError("Sign in to open your pub.", "UNAUTHENTICATED", 401) };
  const key = `${action}:${identity.id}`;
  if (await isLimited(key, key, limit, 60_000, options)) {
    return { ok: false, response: publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true }) };
  }
  return { ok: true, accountId: identity.id };
}

/** The pub, when this account is its verified operator. A pub that does not exist answers like one somebody else runs. */
export async function operatedPub(accountId: string, asked: unknown): Promise<{ ok: true; venueId: string } | Refused> {
  if (typeof asked !== "string" || !asked.trim() || asked.length > VENUE_ID_MAX) {
    return { ok: false, response: publicApiError("Choose a pub.", "INVALID_REQUEST", 400) };
  }
  const target = await resolveWritableVenueId(asked.trim());
  if (!target.ok && target.status === 503) {
    return { ok: false, response: publicApiError(target.error, "STORE_UNAVAILABLE", 503, { retryable: true }) };
  }
  if (!target.ok || !(await venueOperatorsStore().isVerifiedOperator(accountId, target.venueId))) {
    return { ok: false, response: publicApiError("Only an approved operator of this pub can do that.", "NOT_VERIFIED_OPERATOR", 403) };
  }
  return target;
}
