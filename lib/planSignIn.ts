import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { linkSignedIn, noteOpenedLink, tabAttemptId, tabOpenedLink } from "@/lib/guestPlanProof";
import { isPlanId } from "@/lib/planId";
import { PLAN_HANDOFF_PARAMS } from "@/lib/mapArrivalParams";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import {
  IDLE_PLAN_CONTINUATION,
  PLAN_CONTINUATION_MAX_AGE_MS,
  parsePlanContinuation,
  planContinuationIsOwed,
  planContinuationResumes,
  serializePlanContinuation,
  transitionPlanContinuation,
  type PlanContinuation,
  type PlanContinuationEvent,
} from "@/lib/planActionContinuation";

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type PendingPlanAction = { at: number; id: string; path: string };
type GuestPlan = {
  local: Record<string, string>;
  session: Record<string, string>;
  action?: PendingPlanAction;
};

export const PLAN_SIGN_IN_KEY = "pubmax:plan-sign-in:v1";
export const PLAN_LINK_SIGN_IN_KEY = "pubmax:plan-link-sign-in:v1";
export const PLAN_ACTION_RETURN_KEY = "pubmax:plan-action-return:v1";
export const PLAN_ACTION_RETURN_PARAM = "resumePlanAction";
const PLAN_ACTION_SHARE_OPENED = "pubmax:plan-action-share-opened";
export const PUB_IMPORT_REVIEW_KEY = "pubmax:pub-import-review:v1";
const LOCAL_KEYS = ["pubmaxx:plan-route-draft:v1", "pubmax:plan-route-draft:v2", "pubmax:plan-intake:v1"];
export const PLAN_HANDOFF_SESSION_KEYS = [
  "pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2", PUB_IMPORT_REVIEW_KEY, ASK_PLAN_DRAFT_STORAGE_KEY, PLANNING_INTENT_STORAGE_KEY,
] as const;
const MAX_AGE = PLAN_CONTINUATION_MAX_AGE_MS;

export function openPlanSignIn(href: string): void {
  window.location.assign(href);
}

function copy(storage: DraftStorage | null, keys: readonly string[]): Record<string, string> {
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

/** A pending Save owns the return, but an abandoned or expired marker must
 * not block a new login from the header. */
export function hasPendingGuestSave(session: Pick<Storage, "getItem">, owner: string | null = null): boolean {
  try {
    const raw = session.getItem(PLAN_SIGN_IN_KEY);
    const marker = raw ? JSON.parse(raw) : null;
    return Boolean(marker?.action && (marker.owner ?? null) === owner && recent(marker.at));
  } catch {
    return false;
  }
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
    return { local: copy(local, LOCAL_KEYS), session: copy(session, PLAN_HANDOFF_SESSION_KEYS), action: marker.action };
  } catch { return null; }
}

export function restoreGuestPlanAfterSignIn(held: GuestPlan | null, local: DraftStorage | null, session: DraftStorage | null, userId: string): void {
  try {
    if (!held) return;
    for (const [storage, values] of [[local, held.local], [session, held.session]] as const) {
      for (const [key, value] of Object.entries(values)) storage?.setItem(key, value);
    }
    if (held.action) {
      const ready = transitionPlanContinuation({ phase: "awaiting_sign_in", ...held.action }, { type: "signed_in", userId });
      writeContinuation(session, ready);
    }
  } catch {}
}

const halves = (local: DraftStorage | null, session: DraftStorage | null) =>
  ({ local: copy(local, LOCAL_KEYS), session: copy(session, PLAN_HANDOFF_SESSION_KEYS) });

type LinkPlan = { attempt: string; expiresAt: number; local: Record<string, string>; session: Record<string, string> };

function readLinkPlan(local: DraftStorage | null): LinkPlan | null {
  try {
    const held = JSON.parse(local?.getItem(PLAN_LINK_SIGN_IN_KEY) ?? "null") as LinkPlan | null;
    if (!held || held.expiresAt > Date.now()) return held;
    local?.removeItem(PLAN_LINK_SIGN_IN_KEY);
  } catch { /* An unreadable copy holds no Plan. */ }
  return null;
}

/**
 * An emailed link opens a new tab, which holds none of this tab's guest Plan and would
 * clear the device's half. This copy of both halves is for that one attempt.
 */
export function holdGuestPlanForLink(local: DraftStorage | null, session: DraftStorage | null, attempt: string, expiresAt: number): void {
  try {
    const failed = readLinkPlan(local);
    local?.removeItem(PLAN_LINK_SIGN_IN_KEY);
    // The link did not work, and its own tab asks for another one.
    if (failed && tabOpenedLink(session, failed.attempt)) {
      local?.setItem(PLAN_LINK_SIGN_IN_KEY, JSON.stringify({ ...failed, attempt, expiresAt } satisfies LinkPlan));
      return;
    }
    const marker = JSON.parse(session?.getItem(PLAN_SIGN_IN_KEY) ?? "null");
    if (!marker || !recent(marker.at)) return;
    local?.setItem(PLAN_LINK_SIGN_IN_KEY, JSON.stringify({ attempt, expiresAt, ...halves(local, session) } satisfies LinkPlan));
  } catch { /* The sign-in can still proceed. */ }
}

/** The link that a Plan waits for was opened in this tab. The Plan stays in the copy until an account comes through it. */
export function notePlanLinkOpened(local: DraftStorage | null, session: DraftStorage | null, attempt: string): void {
  if (readLinkPlan(local)?.attempt === attempt) noteOpenedLink(session, attempt);
}

/** The guest can carry on in the tab that asked. Only that tab may change the copy. */
export function refreshGuestPlanForLink(local: DraftStorage | null, session: DraftStorage | null): void {
  const held = readLinkPlan(local);
  if (!held || held.attempt !== tabAttemptId(session)) return;
  try {
    local?.setItem(PLAN_LINK_SIGN_IN_KEY, JSON.stringify({ ...held, ...halves(local, session) } satisfies LinkPlan));
  } catch { /* The older copy still holds a Plan. */ }
}

/**
 * The Plan that a link was asked for from, when `userId` came through that link. Only
 * the tab that the link opened takes the tab's half. Every other tab leaves it the copy.
 */
export function guestPlanFromLink(local: DraftStorage | null, session: DraftStorage | null, userId: string): (GuestPlan & { opened: boolean }) | null {
  const held = readLinkPlan(local);
  if (!held || !linkSignedIn(local, session, held.attempt, userId)) return null;
  const opened = tabOpenedLink(session, held.attempt);
  const empty = PLAN_HANDOFF_SESSION_KEYS.every((key) => session?.getItem(key) == null);
  return { local: held.local, session: opened && empty ? held.session : {}, opened };
}

/** An account came from another tab, and this tab cannot tell yet whether it came through that link. */
export function linkPlanAwaitsProof(local: DraftStorage | null, session: DraftStorage | null, userId: string): boolean {
  const held = readLinkPlan(local);
  return held !== null && linkSignedIn(local, session, held.attempt, userId) === null;
}

function ownedContinuation(session: DraftStorage | null, userId: string): PlanContinuation {
  try {
    return parsePlanContinuation(session?.getItem(PLAN_ACTION_RETURN_KEY) ?? null, userId, Date.now());
  } catch { return IDLE_PLAN_CONTINUATION; }
}

function writeContinuation(session: DraftStorage | null, state: PlanContinuation): boolean {
  if (!session) return false;
  try {
    const raw = serializePlanContinuation(state);
    if (raw === null) session.removeItem(PLAN_ACTION_RETURN_KEY);
    else session.setItem(PLAN_ACTION_RETURN_KEY, raw);
    return true;
  } catch { return false; }
}

/** Applies one event to this account's continuation. False when it was refused or not stored. */
function advanceContinuation(session: DraftStorage | null, userId: string, event: PlanContinuationEvent): boolean {
  const before = ownedContinuation(session, userId);
  const after = transitionPlanContinuation(before, event);
  return after !== before && writeContinuation(session, after);
}

function continuationExpiresAt(state: PlanContinuation): number | null {
  return "at" in state ? state.at + MAX_AGE : null;
}

export function planActionDefersHandleClaim(session: DraftStorage | null, userId: string): boolean {
  return planContinuationIsOwed(ownedContinuation(session, userId));
}

export function subscribePlanAction(session: DraftStorage | null, userId: string, onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    clearTimeout(timer);
    const expiresAt = continuationExpiresAt(ownedContinuation(session, userId));
    if (expiresAt !== null) timer = setTimeout(update, expiresAt - Date.now() + 1);
    onChange();
  };
  const expiresAt = continuationExpiresAt(ownedContinuation(session, userId));
  if (expiresAt !== null) timer = setTimeout(update, expiresAt - Date.now() + 1);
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
  if (!next) return null;
  const url = new URL(next, "https://pubmax.invalid");
  return planContinuationResumes(ownedContinuation(session, userId), url.pathname, url.searchParams.get(PLAN_ACTION_RETURN_PARAM)) ? next : null;
}

/** Only the tab that asked to save/send can spend its return ticket, once. */
export function consumePlanActionReturn(session: DraftStorage | null, userId: string, path: string, id: string): boolean {
  return advanceContinuation(session, userId, { type: "returned", userId, path, id });
}

/** A save that needs a handle first lets the handle claim show. The draft stays, so the planner can save it after. */
export function releasePlanActionForHandleClaim(session: DraftStorage | null, userId: string): void {
  advanceContinuation(session, userId, { type: "claiming_handle", userId });
}

export function bindPlanActionToSavedPlan(session: DraftStorage | null, userId: string | undefined, planId: string): void {
  if (userId) advanceContinuation(session, userId, { type: "saved", userId, planId });
}

export function finishPlanActionShare(session: DraftStorage | null, userId: string | undefined, planId: string): boolean {
  if (!userId || !advanceContinuation(session, userId, { type: "shared", userId, planId })) return false;
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(PLAN_ACTION_SHARE_OPENED));
  } catch {}
  return true;
}
