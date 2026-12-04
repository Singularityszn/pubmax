
import { CLASSIC_PLAN_INVITE_TOKEN_PATTERN, ONE_USE_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";
import { safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";

export const PLAN_INVITE_JOIN_HOLD_PREFIX = "pubmax:plan-invite-join:v1:";

const PLAN_INVITE_JOIN_HOLD_TTL_MS = 30 * 60_000;

type HoldStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type Hold = { token: string; accountId: string | null; at: number };

function holdKey(planId: string): string | null {
  return planId ? `${PLAN_INVITE_JOIN_HOLD_PREFIX}${planId}` : null;
}

function isJoinToken(token: unknown): token is string {
  return typeof token === "string" && (CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(token) || ONE_USE_PLAN_INVITE_TOKEN_PATTERN.test(token));
}

function parseHold(raw: string): Hold | null {
  try {
    const hold = JSON.parse(raw) as Partial<Hold> | null;
    if (!hold || !isJoinToken(hold.token) || typeof hold.at !== "number") return null;
    if (hold.accountId !== null && (typeof hold.accountId !== "string" || !hold.accountId)) return null;
    return { token: hold.token, accountId: hold.accountId, at: hold.at };
  } catch {
    return null;
  }
}

export function holdPlanInviteJoin(
  storage: HoldStorage | null,
  planId: string,
  token: string,
  accountId: string | null,
  now: number,
): boolean {
  const key = holdKey(planId);
  if (!key || !isJoinToken(token) || !storage) return false;
  try {
    const value = JSON.stringify({ token, accountId: accountId || null, at: now });
    storage.setItem(key, value);
    return storage.getItem(key) === value;
  } catch {
    return false;
  }
}

export function heldPlanInviteJoin(
  storage: HoldStorage | null,
  planId: string,
  accountId: string | null,
  now: number,
): string | null {
  const key = holdKey(planId);
  if (!key) return null;
  const raw = safeStorageGet(storage, key);
  if (raw === null) return null;
  const hold = parseHold(raw);
  if (!hold || now - hold.at >= PLAN_INVITE_JOIN_HOLD_TTL_MS) {
    safeStorageRemove(storage, key);
    return null;
  }
  if (hold.accountId !== null && hold.accountId !== accountId) return null;
  return hold.token;
}

export function releasePlanInviteJoin(storage: HoldStorage | null, planId: string): void {
  const key = holdKey(planId);
  if (key) safeStorageRemove(storage, key);
}
