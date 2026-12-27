import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import {
  AUTH_ATTEMPT_TTL_MS, linkOf, linkOpenedAt, linkSignedIn, noteLinkSignIn, noteOpenedLink, notePlanOf, noteShownPlanOf, shownPlanOf, tabAskedFor, tabOpenedLink, tabVisits, sameLink, tokenUserId, type AskedLink,
} from "@/lib/guestPlanProof";
import { cyrb53 } from "@/lib/cyrb53";
import { markGuestPlanShared, rememberGuestPlan } from "@/lib/guestPlanDevice";
import { isPlanId } from "@/lib/planId";
import { PLAN_HANDOFF_PARAMS } from "@/lib/mapArrivalParams";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, PLAN_INTAKE_STORAGE_KEY, PLAN_LOCAL_KEYS, PLAN_ONBOARDING_ALTERNATIVE_KEY, PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, PLAN_SESSION_KEYS } from "@/lib/planDraftStorage";
import { emptyDraft, ownerIsAway } from "@/lib/planOwnerHold";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import { safeStorageGet } from "@/lib/safeStorage";
import { forgetTabNote, readTabNote, writeTabNote } from "@/lib/tabNotes";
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
/** The route and the answers of one Plan: the part that is on the device, where every tab writes the same keys. */
export type DeviceHalf = Record<string, string>;
type SignInMarker = { at: number; owner: string | null; plan: DeviceHalf | null; action?: PendingPlanAction };
type GuestPlan = {
  /** The device's owner when the tab went to sign in. Null for a guest. */
  owner: string | null;
  local: DeviceHalf | null;
  session: Record<string, string>;
  /** The older Plan behind "Restore previous plan". */
  older: string | null;
  action?: PendingPlanAction;
};

export const PLAN_SIGN_IN_KEY = "pubmax:plan-sign-in:v1";
/**
 * Session storage: `/plan` says once that a guest's Plan was cleared. It holds the id of the account whose sign-in did
 * that, and nothing from the Plan. No sweep removes it: only that account is told, so it can wait for them.
 */
export const GUEST_PLAN_CLEARED_KEY = "pubmax:guest-plan-cleared:v1";
export const PLAN_LINK_SIGN_IN_KEY = "pubmax:plan-link-sign-in:v1";
export const PLAN_ACTION_RETURN_KEY = "pubmax:plan-action-return:v1";
export const PLAN_ACTION_RETURN_PARAM = "resumePlanAction";
const PLAN_ACTION_SHARE_OPENED = "pubmax:plan-action-share-opened";
export const PUB_IMPORT_REVIEW_KEY = "pubmax:pub-import-review:v1";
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

/**
 * THE RULE: what a person sees in the tab that signs in, or that asked for the
 * link, is what they keep. Another guest can plan in another tab, and the device
 * then holds that guest's half. So a sign-in never trusts the device's half as it
 * stands. It takes only the bytes that this tab itself showed or saved last.
 *
 * What this page showed is in its memory. On another page after a reload, only
 * the device's records that this tab itself wrote last count: the save that its
 * draft names, or the bytes in its note of its own writes. A copy of the tab
 * inherits both with the rest of the tab's storage, and so it can keep what
 * this tab saved, never what another tab saved. The sign-in marker carries them
 * to /login, and the copy for an emailed link carries them to the tab that opens it.
 */
const shownPlans = new WeakMap<object, DeviceHalf>();
/** Session storage: a fingerprint of each device record that this tab wrote last. A page that only shows a record never adds it. */
const WROTE_PLAN_KEY = "pubmax:plan-wrote:v1";

function fingerprint(raw: string): string {
  const [h1, h2] = cyrb53(raw);
  return `${raw.length}:${h2.toString(36)}${h1.toString(36)}`;
}

function readWroteNote(session: Pick<Storage, "getItem">): Record<string, string> {
  try {
    const note: unknown = JSON.parse(session.getItem(WROTE_PLAN_KEY) ?? "null");
    return note && typeof note === "object" ? note as Record<string, string> : {};
  } catch { return {}; }
}

/** This tab wrote `value` to the device's record `key` of the Plan. */
export function noteTabWrote(session: DraftStorage | null, key: string, value: string | null): void {
  if (!session || !(PLAN_LOCAL_KEYS as readonly string[]).includes(key)) return;
  try {
    const note = readWroteNote(session);
    if (value === null) delete note[key];
    else note[key] = fingerprint(value);
    session.setItem(WROTE_PLAN_KEY, JSON.stringify(note));
  } catch { /* Without the note, a reload counts only the save that the draft names. */ }
}

/**
 * "Start a new plan" and "Restore previous plan" moved `to` in front, where `from` was. The Plan set aside can be
 * another guest's, so the one that returns counts as this tab's own only when it left the front as this tab's own.
 */
export function noteTabMoved(session: DraftStorage | null, key: string, from: string | null, to: string | null): void {
  if (!session || from === to) return;
  try {
    const note = readWroteNote(session);
    const asideKey = `${key}:aside`;
    const aside = new Set(note[asideKey]?.split(" "));
    if (from !== null && note[key] === fingerprint(from)) aside.add(note[key]);
    delete note[key];
    if (to !== null && aside.has(fingerprint(to))) note[key] = fingerprint(to);
    if (aside.size > 0) note[asideKey] = [...aside].join(" ");
    session.setItem(WROTE_PLAN_KEY, JSON.stringify(note));
  } catch { /* Without the note, a reload counts only the save that the draft names. */ }
}

export function showTabPlan(
  local: DraftStorage | null, session: DraftStorage | null, saved: Readonly<Record<string, string | null | undefined>> | null,
  /** The person changed the route or the answers here. */
  changedHere = false,
  /** Records that the page read and does not show. They count only while they are what this tab wrote. */
  unseen: readonly string[] = [],
): void {
  if (!session || !saved) return;
  const wrote = readWroteNote(session);
  const plan = Object.fromEntries(PLAN_LOCAL_KEYS.flatMap((key) => {
    const raw = saved[key];
    return raw == null || (unseen.includes(key) && wrote[key] !== fingerprint(raw)) ? [] : [[key, raw]];
  }));
  shownPlans.set(session, plan);
  try {
    const marker = readMarker(session);
    if (marker) session.setItem(PLAN_SIGN_IN_KEY, JSON.stringify({ ...marker, plan } satisfies SignInMarker));
    const held = readLinkPlan(local);
    if (changedHere) noteShownPlanOf(session, undefined);
    else if (held && hasKeys(plan) && samePlan(plan, held.plan) && tabVisits(session, held.address)) noteShownPlanOf(session, held.address);
    if (held && tabAskedFor(session, linkOfPlan(held))) {
      // The tab of a link that did not work shows the route before it has any stops of its own.
      const tab = copy(session, PLAN_HANDOFF_SESSION_KEYS);
      local?.setItem(PLAN_LINK_SIGN_IN_KEY, JSON.stringify({ ...held, plan, tab: Object.keys(tab).length > 0 ? tab : held.tab } satisfies LinkPlan));
    }
  } catch { /* A full storage keeps what this tab showed before. */ }
}

/** The device's half, while it is still what this tab wrote. A change to the Plan leaves the draft naming no save. */
function savedByThisTab(local: DraftStorage | null, session: DraftStorage): DeviceHalf | null {
  try {
    const reference = JSON.parse(session.getItem(PLAN_DRAFT_V2_KEY) ?? "null").draft.routeReference;
    const wrote = readWroteNote(session);
    if (!reference && !hasKeys(wrote)) return {};
    return Object.fromEntries(Object.entries(copy(local, PLAN_LOCAL_KEYS)).filter(([key, raw]) => {
      if (wrote[key] === fingerprint(raw)) return true;
      if (!reference) return false;
      const saved = JSON.parse(raw);
      return saved.savedAt === reference.savedAt && (saved.operationKey ?? saved.createOperationKey ?? saved.routeReference?.operationKey) === reference.operationKey;
    }));
  } catch { return null; }
}

/** The device's half that this page last showed or saved. */
export const shownDeviceHalf = (session: object | null): DeviceHalf => (session && shownPlans.get(session)) ?? {};

function tabShowsPlan(session: object): boolean {
  return Object.keys(shownDeviceHalf(session)).length > 0;
}

/** The account in this tab changed, so what it showed until now is nobody's to take. */
export function forgetTabPlan(session: (object & Partial<Pick<Storage, "removeItem">>) | null): void {
  if (!session) return;
  shownPlans.delete(session);
  try { session.removeItem?.(WROTE_PLAN_KEY); } catch { /* Blocked storage holds no note. */ }
}

function readMarker(session: Pick<Storage, "getItem"> | null): SignInMarker | null {
  try {
    const marker = JSON.parse(session?.getItem(PLAN_SIGN_IN_KEY) ?? "null") as SignInMarker | null;
    return marker && recent(marker.at) ? marker : null;
  } catch { return null; }
}

/**
 * Marks this tab's guest Plan to survive the first sign-in. The draft itself stays where it is.
 * A mark that waits already follows each Plan that this tab shows. So when another tab has replaced this tab's
 * save on the device, a page that has shown no Plan since it loaded keeps that mark, with its time limit.
 */
export function keepGuestPlanForSignIn(
  local: DraftStorage | null,
  session: DraftStorage | null,
  action?: PendingPlanAction,
): boolean {
  try {
    if (!session) return false;
    const owner = local?.getItem("pubmax_account_owner") ?? null;
    const marker = readMarker(session);
    const mine = shownPlans.get(session) ?? savedByThisTab(local, session);
    const waits = !shownPlans.has(session) && marker?.plan && marker.owner === owner && !samePlan(marker.plan, mine ?? {}) ? marker : null;
    const value = JSON.stringify({ at: waits?.at ?? Date.now(), action, owner, plan: waits?.plan ?? mine } satisfies SignInMarker);
    session.setItem(PLAN_SIGN_IN_KEY, value);
    return session.getItem(PLAN_SIGN_IN_KEY) === value;
  } catch {
    return false;
  }
}

/**
 * A person asks to sign in here, from whichever page. The Plan that this tab saved or showed waits for them,
 * and so does an older one that an empty planner can still restore. Never replaces a pending Save.
 */
export function keepTabPlanForSignIn(local: DraftStorage | null, session: DraftStorage | null): void {
  try {
    if (!local || !session || hasPendingGuestSave(session, local.getItem("pubmax_account_owner"))) return;
    // A new tab shows the device's route before it has a draft of its own.
    if (isBlank(copy(session, PLAN_HANDOFF_SESSION_KEYS)) && !session.getItem(PLAN_ONBOARDING_ALTERNATIVE_KEY) && !tabShowsPlan(session)) return;
    keepGuestPlanForSignIn(local, session);
  } catch { /* Storage can be blocked. Sign-in must still open. */ }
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

/** Only the tab that left the composer to save can offer its guest draft. */
export function canReturnToGuestDraft(local: DraftStorage | null, session: DraftStorage | null, from: string | null): boolean {
  const next = safePlanActionReturnTo(from);
  if (!next || !session) return false;
  const url = new URL(next, "https://pubmax.invalid");
  const marker = readMarker(session);
  const route = marker?.plan?.[PLAN_ROUTE_DRAFT_V2_KEY];
  return url.pathname === "/plan" && marker?.owner === null && marker.action?.path === "/plan"
    && marker.action.id === url.searchParams.get(PLAN_ACTION_RETURN_PARAM)
    && (tabHasRoute(session) || Boolean(route && route === safeStorageGet(local, PLAN_ROUTE_DRAFT_V2_KEY)));
}

function recent(at: number): boolean {
  return Number.isFinite(at) && at <= Date.now() && Date.now() - at <= MAX_AGE;
}

/** A pending Save owns the return, but an abandoned or expired marker must
 * not block a new login from the header. */
function hasPendingGuestSave(session: Pick<Storage, "getItem">, owner: string | null = null): boolean {
  const marker = readMarker(session);
  return Boolean(marker?.action && marker.owner === owner);
}

/**
 * Reads this tab's guest Plan as it stands at sign-in, not as it stood at the tap.
 * A mounted composer may have saved it since, and it must get its own bytes back.
 */
export function takeGuestPlanForSignIn(session: DraftStorage | null, owners: readonly (string | null)[] = [null]): GuestPlan | null {
  try {
    const marker = readMarker(session);
    session?.removeItem(PLAN_SIGN_IN_KEY);
    if (!marker || !owners.includes(marker.owner)) return null;
    return {
      owner: marker.owner, local: marker.plan, session: copy(session, PLAN_HANDOFF_SESSION_KEYS),
      older: session?.getItem(PLAN_ONBOARDING_ALTERNATIVE_KEY) ?? null, action: marker.action,
    };
  } catch { return null; }
}

export function olderPlanIsOf(session: Pick<Storage, "getItem"> | null, userId: string): boolean {
  try { return JSON.parse(session?.getItem(PLAN_ONBOARDING_ALTERNATIVE_KEY) ?? "null")?.owner === userId; } catch { return false; }
}

/** The older Plan names its owner, and only that owner can restore it. It goes with the guest's Plan, on the same proof. */
export function giveOlderPlan(session: DraftStorage | null, userId: string, raw = safeStorageGet(session, PLAN_ONBOARDING_ALTERNATIVE_KEY)): void {
  try {
    const older = JSON.parse(raw ?? "null");
    if (older?.owner !== null) return;
    const rollback = older.rollback && { rollback: { ...older.rollback, owner: userId } };
    session?.setItem(PLAN_ONBOARDING_ALTERNATIVE_KEY, JSON.stringify({ ...older, ...rollback, owner: userId }));
  } catch { /* Without room for it, only the Plan on the page stays. */ }
}

export function restoreGuestPlanAfterSignIn(held: GuestPlan | null, local: DraftStorage | null, session: DraftStorage | null, userId: string): void {
  try {
    if (!held) return;
    for (const [storage, values] of [[local, held.local ?? {}], [session, held.session]] as const) {
      for (const [key, value] of Object.entries(values)) storage?.setItem(key, value);
    }
    giveOlderPlan(session, userId, held.older);
    if (held.action) {
      const ready = transitionPlanContinuation({ phase: "awaiting_sign_in", ...held.action }, { type: "signed_in", userId });
      writeContinuation(session, ready);
    }
  } catch {}
}

/**
 * Another tab without proof bound the device first, and cleared this guest's route there.
 * True when the device holds this tab's Plan. A route that the account already has stays.
 */
export function putBackDeviceHalf(local: DraftStorage | null, plan: DeviceHalf | null): boolean {
  try {
    if (Object.keys(copy(local, PLAN_LOCAL_KEYS)).length === 0) {
      for (const [key, value] of Object.entries(plan ?? {})) local?.setItem(key, value);
    }
    return PLAN_LOCAL_KEYS.every((key) => (local?.getItem(key) ?? null) === (plan?.[key] ?? null));
  } catch { return false; }
}

/** `plan` is the device's half and `tab` is the half of the tab that asked. */
type LinkPlan = { attempt: string; address?: string; expiresAt: number; plan: DeviceHalf; tab: Record<string, string> };

const linkOfPlan = (held: LinkPlan) => ({ id: held.attempt, address: held.address, expiresAt: held.expiresAt });
const hasKeys = (values: object | null | undefined): boolean => Object.keys(values ?? {}).length > 0;
const samePlan = (one: DeviceHalf, other: DeviceHalf): boolean => PLAN_LOCAL_KEYS.every((key) => one[key] === other[key]);
/** A planner that was opened and left empty saves a draft too. */
const isBlank = (tab: Record<string, string>): boolean => Object.entries(tab).every(([key, value]) => emptyDraft(key, value));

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
 * clear the device's half. This is the Plan as the asking tab showed it, for the one address of that link.
 *
 * A link that did not work leaves its tab with that guest's Plan. When that tab asks again, the
 * same address keeps the copy, and any other address gets nothing. That stays so when the guest changes the Plan in their own tab.
 */
export function holdGuestPlanForLink(local: DraftStorage | null, session: DraftStorage | null, attempt: string, expiresAt: number, address?: string): void {
  try {
    const held = readLinkPlan(local);
    const plan = readMarker(session)?.plan;
    const tab = copy(session, PLAN_HANDOFF_SESSION_KEYS);
    const shows = shownPlanOf(session);
    if (shows !== undefined && shows !== address) return;
    const sameAddress = held !== null && address !== undefined && held.address === address;
    // A Plan that was made in that tab since goes first.
    const theirs = held !== null && tabVisits(session, held.address) && (!plan || samePlan(plan, held.plan)) && (isBlank(tab) || hasKeys(plan));
    if (theirs && !sameAddress) return notePlanOf(session, held.address);
    if (plan && !(theirs && isBlank(tab)) && !(sameAddress && shows === address && !hasKeys(plan))) {
      notePlanOf(session, undefined);
      local?.setItem(PLAN_LINK_SIGN_IN_KEY, JSON.stringify({ attempt, address, expiresAt, plan, tab } satisfies LinkPlan));
    } else if (sameAddress) local?.setItem(PLAN_LINK_SIGN_IN_KEY, JSON.stringify({ ...held, attempt, expiresAt } satisfies LinkPlan));
  } catch { /* The sign-in can still proceed. */ }
}

/** A link to the guest that a Plan waits for was opened in this tab. The Plan stays in the copy until an account comes through it. */
export function notePlanLinkOpened(local: DraftStorage | null, session: DraftStorage | null, link: AskedLink): void {
  const held = readLinkPlan(local);
  if (held && sameLink(linkOfPlan(held), link)) noteOpenedLink(session, link);
}

/** No link can open a copy after its hour, so a page that loads then removes it. */
export function dropExpiredLinkPlan(local: DraftStorage | null): void {
  readLinkPlan(local);
}

/** Puts the Plan of a link behind "Restore previous plan" of a tab that has its own. Returns the way back, or null when it did not fit there. */
function putBehind(session: DraftStorage | null, held: LinkPlan): (() => void) | null {
  const records = (keys: readonly string[], values: Record<string, string>) => Object.fromEntries(keys.map((key) => [key, values[key] ?? null]));
  const other = { session: records(PLAN_SESSION_KEYS, held.tab), local: records(PLAN_LOCAL_KEYS, held.plan) };
  const before = session?.getItem(PLAN_ONBOARDING_ALTERNATIVE_KEY) ?? null;
  const older = JSON.parse(before ?? "null");
  if (older && !(older.version === 3 && older.phase === "ready" && older.owner === null)) return null;
  session?.setItem(PLAN_ONBOARDING_ALTERNATIVE_KEY, JSON.stringify(older
    ? { ...older, other, otherRequestId: null, archived: [...older.archived, { records: older.other, requestId: older.otherRequestId }] }
    : { version: 3, phase: "ready", owner: null, requestId: null, currentRequestId: null, otherRequestId: null, other, archived: [] }));
  return () => {
    if (before === null) session?.removeItem(PLAN_ONBOARDING_ALTERNATIVE_KEY);
    else session?.setItem(PLAN_ONBOARDING_ALTERNATIVE_KEY, before);
  };
}

/** A link was opened in a tab where another Plan is on the screen. Both stay: that one in front, and the Plan of the link behind it. */
function keepBothPlans(local: DraftStorage | null, session: DraftStorage | null, held: LinkPlan): () => void {
  const nothing = () => {};
  try {
    const marker = readMarker(session);
    const tab = copy(session, PLAN_HANDOFF_SESSION_KEYS);
    if (tabAskedFor(session, linkOfPlan(held)) || (isBlank(tab) && (!hasKeys(marker?.plan) || samePlan(marker!.plan!, held.plan)))) return nothing;
    if (!marker && !keepGuestPlanForSignIn(local, session)) return nothing;
    const unmark = () => { if (!marker) session?.removeItem(PLAN_SIGN_IN_KEY); };
    if (!hasKeys(held.plan) && isBlank(held.tab)) return unmark;
    const takeBack = putBehind(session, held);
    return () => { unmark(); takeBack?.(); };
  } catch { return nothing; }
}

/**
 * An emailed link opens on `/plan`, which already shows the device's route while the page asks who is here.
 * When a guest with another address waits for that route, it is not this account's. Returns the way back.
 */
function leavePlanToItsGuest(local: DraftStorage | null, session: DraftStorage | null, held: LinkPlan | null, userId: string | null, address: string | undefined): () => void {
  const shown = session && (shownPlans.get(session) ?? savedByThisTab(local, session));
  if (!held?.address || !address || held.address === address || !userId || !linkOf(local, userId)) return () => {};
  if (!shown || !hasKeys(held.plan) || !samePlan(shown, held.plan) || tabAskedFor(session, linkOfPlan(held))) return () => {};
  notePlanOf(session, held.address);
  return () => notePlanOf(session, undefined);
}

/** The tab's own draft has a stop, other than the pub that it was opened with. */
function tabHasRoute(session: DraftStorage | null): boolean {
  return [PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY].some((key) => {
    try {
      const saved = JSON.parse(session?.getItem(key) ?? "null");
      const { stops, acceptedAnchor } = saved.draft ?? saved;
      return stops.some((stop: { venueId?: string; venueName?: string }) => (stop.venueId || stop.venueName) && stop.venueId !== acceptedAnchor?.venueId);
    } catch { return false; }
  });
}

/**
 * What a sign-in here does to the Plan. It clears a Plan on the device that nobody keeps: another guest's, or their own
 * from a tab that they closed. A request, a kept pub or an imported list that waits in this tab is not that Plan.
 */
function planAtSignIn(local: DraftStorage | null, session: DraftStorage | null, userId: string): "cleared" | "kept" | "none" {
  try {
    const owner = local?.getItem("pubmax_account_owner") ?? null;
    // Without a guest here, what is on the device is the owner's own.
    if (!local || (owner !== null && !ownerIsAway(local, owner))) return "none";
    const device = copy(local, PLAN_LOCAL_KEYS);
    const answers = JSON.parse(device[PLAN_INTAKE_STORAGE_KEY] ?? "null")?.draft?.settledSteps?.length;
    const onDevice = Boolean(answers || device[PLAN_ROUTE_DRAFT_KEY] || device[PLAN_ROUTE_DRAFT_V2_KEY]);
    // After another owner, an account that arrives keeps nothing of a guest.
    if (owner !== null && owner !== userId) return onDevice || tabHasRoute(session) ? "cleared" : "none";
    if (tabHasRoute(session) || hasKeys(readMarker(session)?.plan) || hasKeys(guestPlanFromLink(local, session, userId)?.local)) return "kept";
    return onDevice ? "cleared" : "none";
  } catch { return "none"; }
}

/**
 * Every sign-in door goes through here before it installs the session. It keeps the guest's Plan for the account,
 * and leaves a notice for `/plan` when the device's Plan goes instead. An unread notice from an earlier sign-in of
 * the same account would contradict a Plan that is kept now, so it goes. Returns the way back.
 */
export function holdGuestPlanForTabSignIn(local: DraftStorage | null, session: DraftStorage | null, accessToken: string, address?: string): () => void {
  const takeBackPlan = holdPlanForTabSignIn(local, session, accessToken, address);
  const userId = tokenUserId(accessToken);
  try {
    if (!session || !userId) return takeBackPlan;
    const plan = planAtSignIn(local, session, userId);
    const before = readTabNote(session, GUEST_PLAN_CLEARED_KEY);
    if (plan === "none" || (plan === "kept" && before !== userId)) return takeBackPlan;
    if (plan === "kept") {
      forgetTabNote(session, GUEST_PLAN_CLEARED_KEY);
      session.removeItem(GUEST_PLAN_CLEARED_KEY);
    } else writeTabNote(session, GUEST_PLAN_CLEARED_KEY, userId);
    return () => {
      takeBackPlan();
      try {
        if (before !== null) return writeTabNote(session, GUEST_PLAN_CLEARED_KEY, before);
        forgetTabNote(session, GUEST_PLAN_CLEARED_KEY);
        session.removeItem(GUEST_PLAN_CLEARED_KEY);
      } catch { /* A notice that stays is only for this account. */ }
    };
  } catch { return takeBackPlan; }
}

/**
 * Every tab hears of an account at the same moment, and one without a Plan would clear the
 * device's half that this tab keeps. So a guest who signs in here leaves it under an attempt
 * that is already complete, before any tab can hear of them. Returns the way back.
 */
function holdPlanForTabSignIn(local: DraftStorage | null, session: DraftStorage | null, accessToken: string, address?: string): () => void {
  const userId = tokenUserId(accessToken);
  const held = readLinkPlan(local);
  // The copy may be from before this tab's Plan. A link that this account came through stays its proof.
  const link = userId && held && linkSignedIn(local, null, linkOfPlan(held), userId) ? linkOf(local, userId) : null;
  const takeBackBoth = held && tabOpenedLink(session, link) ? keepBothPlans(local, session, held) : leavePlanToItsGuest(local, session, held, userId, address);
  const marker = readMarker(session);
  const id = link ?? globalThis.crypto?.randomUUID?.();
  if (!marker?.plan || (marker.owner !== null && marker.owner !== userId) || !userId || !id) return takeBackBoth;
  holdGuestPlanForLink(local, session, id, Date.now() + AUTH_ATTEMPT_TTL_MS, address);
  // This tab takes the copy back, and removes it, when it binds.
  const takeBackOpened = noteOpenedLink(session, { id, address });
  const takeBackSignIn = noteLinkSignIn(local, id, accessToken, address, linkOpenedAt(local, userId));
  return () => {
    takeBackOpened();
    takeBackSignIn();
    takeBackBoth();
    if (readLinkPlan(local)?.attempt !== id) return;
    local?.removeItem(PLAN_LINK_SIGN_IN_KEY);
    // A link that a guest still waits for has its copy again.
    try { if (held) local?.setItem(PLAN_LINK_SIGN_IN_KEY, JSON.stringify(held)); } catch { /* That link then opens without the Plan. */ }
  };
}

/**
 * The Plan that a link was asked for from, when `userId` came through that link. Only
 * the tab that the link opened takes the tab's half. Every other tab leaves it the copy.
 */
export function guestPlanFromLink(local: DraftStorage | null, session: DraftStorage | null, userId: string): (GuestPlan & { opened: boolean }) | null {
  const held = readLinkPlan(local);
  if (!held || !linkSignedIn(local, session, linkOfPlan(held), userId)) return null;
  const opened = tabOpenedLink(session, linkOf(local, userId));
  return { owner: null, local: held.plan, session: opened && isBlank(copy(session, PLAN_HANDOFF_SESSION_KEYS)) ? held.tab : {}, older: null, opened };
}

/** An account came from another tab, and this tab cannot tell yet whether it came through that link. */
export function linkPlanAwaitsProof(local: DraftStorage | null, session: DraftStorage | null, userId: string): boolean {
  const held = readLinkPlan(local);
  return held !== null && linkSignedIn(local, session, linkOfPlan(held), userId) === null;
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

/** `guestSave` is a save with no account. The browser then remembers the Plan, to offer an account once its link is out. */
export function bindPlanActionToSavedPlan(session: DraftStorage | null, userId: string | undefined, planId: string, guestSave = false): void {
  if (guestSave) rememberGuestPlan(planId);
  else if (userId) advanceContinuation(session, userId, { type: "saved", userId, planId });
}

export function finishPlanActionShare(session: DraftStorage | null, userId: string | undefined, planId: string): boolean {
  if (!userId) markGuestPlanShared(planId);
  if (!userId || !advanceContinuation(session, userId, { type: "shared", userId, planId })) return false;
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(PLAN_ACTION_SHARE_OPENED));
  } catch {}
  return true;
}
