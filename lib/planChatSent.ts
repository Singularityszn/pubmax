import type { Route } from "next";

import { isPlanId } from "@/lib/planId";
import { PLAN_CHAT_SENT_KEY } from "@/lib/savedPlanKeys";

// Which group chat a host sent each plan to, so the plan card can lead with
// "Open the chat" after the send. One device key for the signed-in account:
// it is in DEVICE_IDENTITY_LOCAL_KEYS, so a sign-out or account switch clears
// it, and the owner stamp keeps one account from reading another's record.

export { PLAN_CHAT_SENT_KEY };
export const PLAN_CHAT_SENT_EVENT = "pubmax:plan-chat-sent";

/** Older records fall off first, so the key never grows without bound. */
const PLAN_CHAT_SENT_LIMIT = 50;
const CONVERSATION_ID = /^[A-Za-z0-9_-]{1,128}$/;

type StorageLike = Pick<Storage, "getItem" | "setItem">;
type Record_ = { ownerId: string; sent: Array<[planId: string, conversationId: string]> };

function readRecord(storage: StorageLike | null, ownerId: string): Record_ {
  const empty: Record_ = { ownerId, sent: [] };
  let raw: string | null = null;
  try {
    raw = storage?.getItem(PLAN_CHAT_SENT_KEY) ?? null;
  } catch {
    return empty;
  }
  if (!raw) return empty;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return empty;
    const { ownerId: storedOwner, sent } = parsed as { ownerId?: unknown; sent?: unknown };
    if (storedOwner !== ownerId || !Array.isArray(sent)) return empty;
    return {
      ownerId,
      sent: sent.filter((entry): entry is [string, string] =>
        Array.isArray(entry)
        && typeof entry[0] === "string" && isPlanId(entry[0])
        && typeof entry[1] === "string" && CONVERSATION_ID.test(entry[1]),
      ),
    };
  } catch {
    return empty;
  }
}

/** The chat this account sent the plan to on this device, or null. */
export function readPlanChatSent(
  storage: StorageLike | null,
  ownerId: string | null | undefined,
  planId: string,
): string | null {
  if (!ownerId) return null;
  return readRecord(storage, ownerId).sent.find(([sentPlan]) => sentPlan === planId)?.[1] ?? null;
}

/** The newest group used for a different plan on this device, or null. */
export function readLastPlanChatSent(
  storage: StorageLike | null,
  ownerId: string | null | undefined,
  excludingPlanId: string,
): { planId: string; conversationId: string } | null {
  if (!ownerId) return null;
  const entry = readRecord(storage, ownerId).sent.slice().reverse().find(([sentPlan]) => sentPlan !== excludingPlanId);
  return entry ? { planId: entry[0], conversationId: entry[1] } : null;
}

/** Records a send. The newest send of a plan replaces its older one. */
export function rememberPlanChatSent(
  storage: StorageLike | null,
  ownerId: string,
  planId: string,
  conversationId: string,
): void {
  if (!isPlanId(planId) || !CONVERSATION_ID.test(conversationId)) return;
  const record = readRecord(storage, ownerId);
  const sent = [...record.sent.filter(([sentPlan]) => sentPlan !== planId), [planId, conversationId] as [string, string]]
    .slice(-PLAN_CHAT_SENT_LIMIT);
  try {
    storage?.setItem(PLAN_CHAT_SENT_KEY, JSON.stringify({ ownerId, sent }));
  } catch {
    return;
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PLAN_CHAT_SENT_EVENT));
}

/** The chat, with the plan as the way back. */
export function planChatHref(conversationId: string, planId: string): Route {
  return `/messages/${encodeURIComponent(conversationId)}?from=${encodeURIComponent(`/plan/${planId}`)}` as Route;
}

/** Bound the number of old Plan reads. A send is a candidate, never proof of a night. */
export function recentChatPlans(storage: StorageLike | null, ownerId: string, groupId: string, current: string) {
  const others = readRecord(storage, ownerId).sent.filter(([, chat]) => chat === groupId).map(([id]) => id);
  return [...new Set([current, ...others.reverse()])].slice(0, 8);
}
