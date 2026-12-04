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
const PLAN_ACTION_SHARE_OPENED = "pubmax:plan-action-share-opened";
export const PUB_IMPORT_REVIEW_KEY = "pubmax:pub-import-review:v1";
const LOCAL_KEYS = ["pubmaxx:plan-route-draft:v1", "pubmax:plan-route-draft:v2", "pubmax:plan-intake:v1"];
const SESSION_KEYS = ["pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2", PUB_IMPORT_REVIEW_KEY, "pubmax:ask-plan-draft:v1"];
const MAX_AGE = 30 * 60_000;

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
    if (!session) return false;
    const owner = local?.getItem("pubmax_account_owner") ?? null;
    session.setItem(PLAN_SIGN_IN_KEY, JSON.stringify({ at: Date.now(), action, owner }));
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

function recent(at: number): boolean {
  return Number.isFinite(at) && at <= Date.now() && Date.now() - at <= MAX_AGE;
}

/**
 * Reads the guest Plan as it stands at sign-in, not as it stood at the tap.
 * A mounted composer may have saved it since, and it must get its own bytes back.
 */
export function takeGuestPlanForSignIn(local: DraftStorage | null, session: DraftStorage | null, owner: string | null = null): GuestPlan | null {
  try {
    const raw = session?.getItem(PLAN_SIGN_IN_KEY) ?? null;
    session?.removeItem(PLAN_SIGN_IN_KEY);
    const marker = raw ? JSON.parse(raw) : null;
    if (!marker || !recent(marker.at) || (marker.owner ?? null) !== owner) return null;
    return { local: copy(local, LOCAL_KEYS), session: copy(session, SESSION_KEYS), action: marker.action };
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
    return action && action.userId === userId && recent(action.at) ? action : null;
  } catch { return null; }
}

export function planActionDefersHandleClaim(session: DraftStorage | null, userId: string): boolean {
  return ownedPlanAction(session, userId) !== null;
}

export function subscribePlanAction(session: DraftStorage | null, userId: string, onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    clearTimeout(timer);
    const action = ownedPlanAction(session, userId);
    if (action) timer = setTimeout(update, action.at + MAX_AGE - Date.now() + 1);
    onChange();
  };
  const action = ownedPlanAction(session, userId);
  if (action) timer = setTimeout(update, action.at + MAX_AGE - Date.now() + 1);
  window.addEventListener(PLAN_ACTION_SHARE_OPENED, update);
  window.addEventListener("focus", update);
  return () => {
    clearTimeout(timer);
    window.removeEventListener(PLAN_ACTION_SHARE_OPENED, update);
    window.removeEventListener("focus", update);
  };
}

/**
 * An emailed link opened in another tab signs this account in everywhere, but only
 * the tab that tapped Save or Send holds the Plan. That tab goes back to it.
 */
export function ownedPlanActionReturn(session: DraftStorage | null, userId: string, from: string | null): string | null {
  const next = safePlanActionReturnTo(from);
  const action = ownedPlanAction(session, userId);
  if (!next || !action?.id) return null;
  const url = new URL(next, "https://pubmax.invalid");
  return action.path === url.pathname && action.id === url.searchParams.get(PLAN_ACTION_RETURN_PARAM) ? next : null;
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

export function bindPlanActionToSavedPlan(session: DraftStorage | null, userId: string | undefined, planId: string): void {
  const action = userId ? ownedPlanAction(session, userId) : null;
  if (action?.path !== "/plan") return;
  try {
    session?.setItem(PLAN_ACTION_RETURN_KEY, JSON.stringify({ ...action, id: null, path: `/plan/${planId}` }));
  } catch {}
}

export function finishPlanActionShare(session: DraftStorage | null, userId: string | undefined, planId: string): boolean {
  if (!userId || ownedPlanAction(session, userId)?.path !== `/plan/${planId}`) return false;
  try {
    session?.removeItem(PLAN_ACTION_RETURN_KEY);
    if (typeof window !== "undefined") window.dispatchEvent(new Event(PLAN_ACTION_SHARE_OPENED));
    return true;
  } catch { return false; }
}
