import "server-only";

import { publicApiError } from "@/lib/apiError";
import { callerAuthIdentity } from "@/lib/authServer";
import { isLimited } from "@/lib/pintDrops";
import { currentGrant, pubStaffStore, type PubWriter } from "@/lib/pubStaffStore";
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
  const identity = await callerAuthIdentity(request);
  if (!identity) return { ok: false, response: publicApiError("Sign in to open your pub.", "UNAUTHENTICATED", 401) };
  const key = `${action}:${identity.id}`;
  if (await isLimited(key, key, limit, 60_000, options)) {
    return { ok: false, response: publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true }) };
  }
  return { ok: true, accountId: identity.id };
}

const denied = (): Refused => ({ ok: false, response: publicApiError("Only an approved operator of this pub can do that.", "NOT_VERIFIED_OPERATOR", 403) });

type Access = { ok: true; venueId: string; writer: PubWriter } | Refused;

export function operatedPub(accountId: string, asked: unknown): Promise<Access> {
  return checkPub(accountId, asked);
}

export function shiftPub(accountId: string, asked: unknown, work: "tabs" | "count"): Promise<Access> {
  return checkPub(accountId, asked, work);
}

/** An in-flight read can outlive a shift. A replacement invitation is a new grant. */
export async function shiftResponse(pub: Extract<Access, { ok: true }>, work: "tabs" | "count", response: Response) {
  if (typeof pub.writer === "string") return response;
  const active = await shiftPub(pub.writer.actor, pub.venueId, work);
  if (!active.ok) return active.response;
  return typeof active.writer !== "string" && active.writer.grant === pub.writer.grant ? response : denied().response;
}

async function checkPub(accountId: string, asked: unknown, work?: "tabs" | "count"): Promise<Access> {
  if (typeof asked !== "string" || !asked.trim() || asked.length > VENUE_ID_MAX) {
    return { ok: false, response: publicApiError("Choose a pub.", "INVALID_REQUEST", 400) };
  }
  const target = await resolveWritableVenueId(asked.trim());
  if (!target.ok && target.status === 503) {
    return { ok: false, response: publicApiError(target.error, "STORE_UNAVAILABLE", 503, { retryable: true }) };
  }
  if (!target.ok) return denied();
  const { venueId } = target;
  if (await venueOperatorsStore().isVerifiedOperator(accountId, venueId)) return { ...target, writer: accountId };
  if (!work) return denied();
  try {
    const [grant] = await pubStaffStore().read({ accountId, venueId }) ?? [];
    if (!grant?.accepted || (work === "count" && grant.role !== "manager") || !await currentGrant(grant)) return denied();
    return { ...target, writer: { grant: grant.id, actor: accountId, keeper: grant.keeper } };
  } catch {
    return { ok: false, response: publicApiError("We could not check your access. Try again.", "STORE_UNAVAILABLE", 503) };
  }
}
