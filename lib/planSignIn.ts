import { isPlanId } from "@/lib/planId";
import { PLAN_HANDOFF_PARAMS } from "@/lib/mapArrivalParams";

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type PendingPlanAction = { at: number; id: string | null; path: string };
type GuestPlan = {
  local: Record<string, string>;
  session: Record<string, string>;
  action?: PendingPlanAction;
};

export const PLAN_SIGN_IN_KEY = "pubmax:plan-sign-in:v1";
export const PLAN_ACTION_RETURN_KEY = "pubmax:plan-action-return:v1";
export const PLAN_ACTION_RETURN_PARAM = "resumePlanAction";
export const PLAN_ACTION_SHARE_OPENED = "pubmax:plan-action-share-opened";
export const PUB_IMPORT_REVIEW_KEY = "pubmax:pub-import-review:v1";
const LOCAL_KEYS = ["pubmaxx:plan-route-draft:v1", "pubmax:plan-route-draft:v2", "pubmax:plan-intake:v1"];
const SESSION_KEYS = ["pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2", PUB_IMPORT_REVIEW_KEY, "pubmax:ask-plan-draft:v1"];
const MAX_AGE = 30 * 60_000;
const DEFERRAL_MAX_AGE = 24 * 60 * 60_000;

export function openPlanSignIn(href: string): void {
  window.location.assign(href);
}

function copy(storage: DraftStorage | null, keys: string[]): Record<string, string> {
  return Object.fromEntries(keys.flatMap((key) => {
    const value = storage?.getItem(key);
    return value == null ? [] : [[key, value]];
  }));
}

/** Marks this tab's guest Plan to survive the first sign-in. The draft itself stays where it is. */
export function keepGuestPlanForSignIn(
  local: DraftStorage | null,
  session: DraftStorage | null,
  action?: PendingPlanAction,
): boolean {
  try {
    if (!session || local?.getItem("pubmax_account_owner")) return false;
    session.setItem(PLAN_SIGN_IN_KEY, JSON.stringify({ at: Date.now(), action }));
    return true;
  } catch {
    return false;
  }
}

export function preparePlanActionReturn(local: DraftStorage | null, session: DraftStorage | null, url: URL): string | null {
  const id = globalThis.crypto?.randomUUID?.();
  if (!id) return null;
  const path = url.pathname;
  if (!keepGuestPlanForSignIn(local, session, { id, path, at: Date.now() })) return null;
  for (const key of PLAN_HANDOFF_PARAMS) url.searchParams.delete(key);
  url.searchParams.set(PLAN_ACTION_RETURN_PARAM, id);
  return `${path}${url.search}${url.hash}`;
}

export function safePlanActionReturnTo(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null;
  try {
    const url = new URL(raw, "https://pubmax.invalid");
    if (raw.split(/[?#]/)[0] !== url.pathname) return null;
    if (url.pathname !== "/plan" && !(url.pathname.startsWith("/plan/") && isPlanId(url.pathname.slice(6)))) return null;
    if (url.hash && url.hash !== "#share") return null;
    const ids = url.searchParams.getAll(PLAN_ACTION_RETURN_PARAM);
    if (ids.length !== 1 || !isPlanId(ids[0])) return null;
    for (const key of PLAN_HANDOFF_PARAMS) url.searchParams.delete(key);
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return null; }
}

function recent(at: number, maxAge = MAX_AGE): boolean {
  return Number.isFinite(at) && at <= Date.now() && Date.now() - at <= maxAge;
}

/** The guest came back without signing in, so a later sign-in elsewhere is not this Save or Send. */
export function abandonPlanActionSignIn(session: DraftStorage | null): void {
  try {
    const marker = JSON.parse(session?.getItem(PLAN_SIGN_IN_KEY) ?? "null");
    if (marker?.action) session?.setItem(PLAN_SIGN_IN_KEY, JSON.stringify({ at: marker.at }));
  } catch {}
}

function signInFinishesAction(action: PendingPlanAction | undefined): PendingPlanAction | undefined {
  const here = globalThis.location;
  if (!action || !here) return undefined;
  if (here.pathname === action.path) return action;
  if (here.pathname !== "/login") return undefined;
  const from = safePlanActionReturnTo(new URLSearchParams(here.search).get("from"));
  if (!from) return undefined;
  return new URL(from, "https://pubmax.invalid").searchParams.get(PLAN_ACTION_RETURN_PARAM) === action.id ? action : undefined;
}

/**
 * Reads the guest Plan as it stands at sign-in, not as it stood at the tap.
 * A mounted composer may have saved it since, and it must get its own bytes back.
 */
export function takeGuestPlanForSignIn(local: DraftStorage | null, session: DraftStorage | null): GuestPlan | null {
  try {
    const raw = session?.getItem(PLAN_SIGN_IN_KEY) ?? null;
    session?.removeItem(PLAN_SIGN_IN_KEY);
    const marker = raw ? JSON.parse(raw) : null;
    if (!marker || !recent(marker.at)) return null;
    return { local: copy(local, LOCAL_KEYS), session: copy(session, SESSION_KEYS), action: signInFinishesAction(marker.action) };
  } catch { return null; }
}

export function restoreGuestPlanAfterSignIn(held: GuestPlan | null, local: DraftStorage | null, session: DraftStorage | null, userId: string): void {
  try {
    if (!held) return;
    for (const [storage, values] of [[local, held.local], [session, held.session]] as const) {
      for (const [key, value] of Object.entries(values)) storage?.setItem(key, value);
    }
    if (held.action) session?.setItem(PLAN_ACTION_RETURN_KEY, JSON.stringify({ ...held.action, userId }));
  } catch {}
}

function ownedPlanAction(session: DraftStorage | null, userId: string) {
  try {
    const action = JSON.parse(session?.getItem(PLAN_ACTION_RETURN_KEY) ?? "null") as
      (PendingPlanAction & { userId: string }) | null;
    return action && action.userId === userId && recent(action.at, DEFERRAL_MAX_AGE) ? action : null;
  } catch { return null; }
}

export function planActionDefersHandleClaim(session: DraftStorage | null, userId: string): boolean {
  return ownedPlanAction(session, userId) !== null;
}

/** Only the tab that asked to save/send can spend its return ticket, once. */
export function consumePlanActionReturn(session: DraftStorage | null, userId: string, path: string, id: string): boolean {
  const action = ownedPlanAction(session, userId);
  if (!action || !recent(action.at) || action.path !== path || action.id !== id || !session) return false;
  try {
    session.setItem(PLAN_ACTION_RETURN_KEY, JSON.stringify({ ...action, id: null }));
    return true;
  } catch { return false; }
}

export function finishPlanActionShare(session: DraftStorage | null, userId: string | undefined): boolean {
  if (!userId || !ownedPlanAction(session, userId)) return false;
  try {
    session?.removeItem(PLAN_ACTION_RETURN_KEY);
    if (typeof window !== "undefined") window.dispatchEvent(new Event(PLAN_ACTION_SHARE_OPENED));
    return true;
  } catch { return false; }
}
