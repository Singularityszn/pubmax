import { TAB_VIEW_KEY } from "@/lib/mapLocationExposure";
import { ADD_LINK_DOOR_PREFIX } from "@/lib/addLinkToken";
import { providerOwnsSession, readProviderAuthState, readProviderAccountRevision } from "@/lib/authProviderRevision";
import { PUB_VISIT_DOOR_PREFIX } from "@/lib/pubVisitReturn";
import { DESTINATION_INTENT_KEY, DESTINATION_LEGACY_AREA_KEY } from "@/lib/destinationIntent";
// The signed-in account is the only identity authority on a device.
//
// WHY THIS EXISTS: a drinker signed out of one account and created a second one
// in the same browser. Nothing cleared the first account's device-cached
// artifacts, so `pubmax_handle` outlived the session that earned it and every
// surface that reads it - the You tab, the profile route, the follow actor -
// kept answering with the previous person's handle. The account was right and
// the app was wrong about who it belonged to, which is worse than a missing
// answer: the reader has no way to tell there is anything to disbelieve.
//
// THE RULE: a device artifact may claim to be the signed-in account only while
// the stamped owner IS that account. Any other user id - a second account, a
// device that predates this stamp, a browser whose stamp was evicted - is not
// proof of ownership, so the whole set is dropped in ONE pass and the server
// read re-establishes the truth. Dropping is cheap and self-healing:
// `resolveCanonicalIdentity` rewrites the handle on the next tick.
//
// WHAT IS NOT HERE: a device-only artifact that never claimed account backing.
// Night Profile clearing and provider sign-out retention follow
// docs/rules/lib-identity-accounts-and-sessions.md.

import {
  NIGHT_PROFILE_DEVICE_KEY,
  readDeviceNightProfileProvenance,
} from "@/lib/nightProfileDeviceProvenance";
import { PUB_SAVE_KEY, readPubSave } from "@/lib/pubSaveIntent";
import { PINT_DROP_SIGN_IN_HANDOFF_KEY } from "@/lib/pintDropSignInKeys";
import { dropPlanCopiesOfOthers, PLAN_COPIES_KEY } from "@/lib/planDeviceCopy";
import { PLAN_MUTATION_OUTBOX_KEY, readHeldCheckIns, writeHeldCheckIns } from "@/lib/planHeldCheckIns";
import { PLAN_INVITE_JOIN_HOLD_PREFIX } from "@/lib/planInviteJoinHold";
import { dropHeldPricesOfOthers, forgetHeldPrices, HELD_PRICE_TAB_KEY } from "@/lib/heldPrice";
import { INVITE_RSVP_DEVICE_PREFIX } from "@/lib/planInvite";
import { PLAN_INVITE_RSVP_DOOR_PREFIX, PLAN_SHORTLIST_VOTE_DOOR_PREFIX } from "@/lib/planStorageKeys";
import { COMMENT_DRAFT_PREFIX } from "@/lib/socialDrafts";
import { PUB_SEND_BATCH_PREFIX } from "@/lib/pubSendBatch";
import { endNightDirections } from "@/lib/legRouteOnMap";
import { forgetOutingSteps } from "@/lib/outingStepsSession";
import { forgetAttemptAddress, guestPlanIsSomebodyElses, guestProvedToBe, guestTabIsFromBefore, isGuestTab, isGuestTabOf, noteGuestTab, LINK_SIGN_IN_KEY, tabMadeSignIn, TAB_SIGN_IN_KEY } from "@/lib/guestPlanProof";
import { PLAN_ONBOARDING_ALTERNATIVE_KEY, PLAN_SESSION_KEYS } from "@/lib/planDraftStorage";
import { emptyDraft, giveBackOwnerPlan, PLAN_OWNER_HOLD_KEY, PLAN_OWNER_HOLD_PREFIX, setAsideOwnerPlan, settleLateSave, tabKeepsOwnerPlan } from "@/lib/planOwnerHold";
import { forgetTabPlan, giveOlderPlan, GUEST_PLAN_CLEARED_KEY, guestPlanFromLink, olderPlanIsOf, PLAN_ACTION_RETURN_KEY, PLAN_LINK_SIGN_IN_KEY, PLAN_SIGN_IN_KEY, PLAN_HANDOFF_SESSION_KEYS, PUB_IMPORT_REVIEW_KEY, putBackDeviceHalf, takeGuestPlanForSignIn, restoreGuestPlanAfterSignIn, shownDeviceHalf } from "@/lib/planSignIn";
import { claimPubImportReview, putBackPubImportReview, readPubImportReview } from "@/lib/pubImportReview";
import { LIVE_SHARE_MARK_KEY, warnOfLiveSharesLeft } from "@/lib/liveLocationDeparture";
import { LAST_MAP_PICTURE_KEY } from "@/lib/lastMapPicture";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { SAVED_CRAWLS_TAB_KEY } from "@/lib/savedCrawlsPlace";
import { forgetTabNote, holdsTypedWork, holdsUnstoredWork, noteTypedWork, readTabNote, writeTabNote } from "@/lib/tabNotes";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";

/** Which account the device-cached identity artifacts below belong to. */
export const DEVICE_ACCOUNT_OWNER_KEY = "pubmax_account_owner";
export const LAST_CREW_STORAGE_KEY = "pubmax-last-crew-v1";
export const NEAR_DRINK_FILTERS_KEY = "pubmax:near-drink:v1";
const TAB_ACCOUNT_OWNER_KEY = "pubmax:tab-account-owner:v1";
/** Local storage: a new value each time this device gets another owner or loses its owner. It names nobody. */
const ACCOUNT_CHANGE_KEY = "pubmax:account-change:v1";
/** The price form says once that a guest's draft was cleared. It names no pub and no price. */
const GUEST_PRICE_CLEARED_KEY = "pubmax:guest-price-cleared:v1";

export const PLAN_HOST_NAME_KEY = "pubmax:plan-host-name:v1";

/** Same-tab notice that the device identity set changed under a reader. */
export const DEVICE_IDENTITY_CHANGED_EVENT = "pubmax:device-identity-changed";

/**
 * Every localStorage artifact that speaks for the signed-in account. A key
 * belongs here when reading it could make the app name, route, or act as a
 * person - not merely when it is a preference the account happens to hold.
 */
export const DEVICE_IDENTITY_LOCAL_KEYS = [
  "pubmax:price-alert-device",
  PUB_SAVE_KEY,
  NEAR_DRINK_FILTERS_KEY,
  DESTINATION_INTENT_KEY,
  DESTINATION_LEGACY_AREA_KEY,
  // The handle every composer, actor and profile route signs with.
  "pubmax_handle",
  "pubmax:last-logged-drink:v1",
  // Legacy comment-only handle.
  "pubmax:comment:handle",
  // A self-asserted Round handle, which the diary attributes spend to.
  "pubmax_round_anonymous_identity_v1",
  // An armed account nudge belongs to the person who armed it.
  "pubmax:identityNudge:pending:v1",
  "pubmax:identityNudge:pendingAt:v1",
  "pubmax:identityNudge:dismissedAt:v1",
  // Badge event opt-ins are chosen on the owner's own profile.
  "pubmax-badge-event-opt-ins",
  // An older plan composer saved the host name here. Old devices still hold it.
  PLAN_HOST_NAME_KEY,
  "pubmaxx:plan-route-draft:v1",
  "pubmax:plan-route-draft:v2",
  "pubmax:plan-intake:v1",
  PLAN_OWNER_HOLD_KEY,
  // The plans this member can open without signal.
  PLAN_COPIES_KEY,
  // Check-ins that the server does not have yet, with their pubs.
  PLAN_MUTATION_OUTBOX_KEY,
  // The Pub Pal this browser last saved (lib/localPal.ts): its name and
  // portrait stand in the dock, on the map and on the recap postcard.
  "pubmax_pub_pal_v1",
  // Tonight's answer to the Pal's evening question (lib/palNightQuestion.ts).
  "pubmax:pal-night-answer:v1",
  // The Pal's stamp book of answered price quests (lib/palQuest.ts).
  "pubmax:pal-quest-stamps:v1",
  // This account's unconfirmed Pint Drops (lib/optimisticSpillPost.ts): a
  // failed one carries a Retry that would post it under whoever is signed in.
  "pubmax:optimistic-spill-posts:v1",
  // The pub this account last marked "I'm here" at (usePresence): live location.
  "pubmax:presence-mark:v1",
  // The Plan this account shares its live spot with. Its Stop acts as that account.
  LIVE_SHARE_MARK_KEY,
  // The group chat each plan was sent to (lib/planChatSent.ts).
  "pubmax:plan-chat-sent:v1",
] as const;

/**
 * The nights and crawls of whoever uses this device. They go when an account
 * leaves. With no account they belong to the guest, who keeps them, also
 * through a first sign-in.
 */
const DEVICE_NIGHT_KEYS = [
  // lib/nightsKept.ts
  "pubmax:nights-kept:v1",
  // lib/crawlCompletion.ts
  "pubmax_crawl_progress",
  "pubmax_crawl_celebration",
  "pubmax_crawl_quest",
] as const;

/** The sessionStorage half of the same set. */
export const DEVICE_IDENTITY_SESSION_KEYS = [
  TAB_VIEW_KEY,
  "pubmax:pal-comparison:v1",
  ...PLAN_HANDOFF_SESSION_KEYS,
  PLAN_SIGN_IN_KEY,
  TAB_SIGN_IN_KEY,
  PLAN_ACTION_RETURN_KEY,
  PLAN_ONBOARDING_ALTERNATIVE_KEY,
  PLAN_OWNER_HOLD_KEY,
  // Private turn orders for this account's Rounds, kept only in this tab.
  "pubmax:wild-round-rota:v1",
  // Who a referral asked the arriving account to follow back.
  "pubmax:referral-follow-handle",
  // The one-shot arrival greeting names a person.
  "pubmax:arrival-welcome:v1",
  // Somebody else's draft went at this account's arrival. The next person was not there.
  GUEST_PRICE_CLEARED_KEY,
  // What this tab did with saved prices (lib/heldPrice.ts).
  HELD_PRICE_TAB_KEY,
  "pubmaxx:price-mission-dismiss:v1",
  // Which of this tab's history entries belong to this account's saved crawls.
  SAVED_CRAWLS_TAB_KEY,
] as const;

const PINT_DROP_DRAFT_PREFIX = "pubmax_pint_drop_draft:";
const DEVICE_IDENTITY_SESSION_PREFIXES = ["pubmax:map-spots:v1:guest:", PINT_DROP_DRAFT_PREFIX, COMMENT_DRAFT_PREFIX, PUB_SEND_BATCH_PREFIX] as const;

let sessionRevision = 0;
let strangerArrivals = 0;
const sessionListeners = new Set<() => void>();

export function readDeviceAccountSessionRevision(): number {
  return sessionRevision;
}

export function subscribeDeviceAccountSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => { sessionListeners.delete(listener); };
}

type WritableStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type SweepableStorage = WritableStorage & Partial<Pick<Storage, "key" | "length">>;

function readKey(storage: WritableStorage | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function prefixedKeys(storage: SweepableStorage | null, prefixes: readonly string[]): string[] {
  const prefixed: string[] = [];
  try {
    const length = storage?.length ?? 0;
    for (let index = 0; index < length; index += 1) {
      const key = storage?.key?.(index);
      if (key && prefixes.some((prefix) => key.startsWith(prefix))) prefixed.push(key);
    }
  } catch {}
  return prefixed;
}

// This page wrote the notice for a guest's price, so no account has read it. A notice that a page load finds beside a stamp is older.
let priceNoticeIsNew = false;

/**
 * A notice in a tab that nobody owned is from a clearing since the last sign-out, and so is one that this page wrote.
 * The arrival's sweep must keep it.
 */
function unownedTabNotice(session: SweepableStorage | null, tabOwner: string | null, typedPriceGoes: boolean): string | null {
  return (tabOwner === null || priceNoticeIsNew ? readTabNote(session, GUEST_PRICE_CLEARED_KEY) : null) ?? (typedPriceGoes ? "1" : null);
}

function restorePriceNotice(session: WritableStorage | null, value: string | null): void {
  if (value !== null) writeTabNote(session, GUEST_PRICE_CLEARED_KEY, value);
}

/** This tab holds a price draft, stored or only on the screen. */
export function tabHoldsPriceDraft(session: SweepableStorage | null): boolean {
  return holdsUnstoredWork(session, "price") || prefixedKeys(session, [PINT_DROP_DRAFT_PREFIX]).length > 0;
}

/** The open Plan of this tab, at each save. */
export function noteTypedPlan(draft: object, stored: boolean): void {
  noteTypedWork("plan", !emptyDraft(PLAN_SESSION_KEYS[0], JSON.stringify(draft)), stored);
}

/** `/plan` is open. A Plan that it found in the tab counts before anybody edits it. Returns what to do when the page closes. */
export function noteOpenPlan(session: WritableStorage | null): () => void {
  if (tabStoresPlan(session)) noteTypedWork("plan", true, true);
  return () => noteTypedWork("plan", false);
}

function tabStoresPlan(session: WritableStorage | null, kept: readonly string[] = []): boolean {
  return PLAN_HANDOFF_SESSION_KEYS.some((key) => {
    const value = kept.includes(key) ? null : readKey(session, key);
    return value !== null && !emptyDraft(key, value);
  });
}

function removePrefixed(storage: SweepableStorage | null, prefixes: readonly string[]): void {
  for (const key of prefixedKeys(storage, prefixes)) removeKey(storage, key);
}

function removeKey(storage: WritableStorage | null, key: string): void {
  forgetTabNote(storage, key);
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Blocked storage cannot hold a stale identity either.
  }
}

function writeKey(
  storage: WritableStorage | null,
  key: string,
  value: string,
): void {
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Account ownership is durable even when browser storage is blocked.
  }
}

/**
 * Drop every device artifact that claims to be an account, in one pass. The
 * owner stamp is left to the caller: a sign-out removes it, an account change
 * replaces it, and doing that inside this function would hide which happened.
 */
export function clearDeviceAccountArtifacts(
  local: SweepableStorage | null,
  session: SweepableStorage | null = null,
  keptPlan: Record<string, string> = {},
): void {
  warnOfLiveSharesLeft(local);
  for (const key of DEVICE_IDENTITY_LOCAL_KEYS) {
    // Never removed and written back: another tab could read the gap.
    const kept = keptPlan[key];
    if (kept === undefined) removeKey(local, key);
    else writeKey(local, key, kept);
  }
  if (readKey(local, DEVICE_ACCOUNT_OWNER_KEY) !== null) {
    for (const key of DEVICE_NIGHT_KEYS) removeKey(local, key);
  }
  removeKey(local, LAST_CREW_STORAGE_KEY);
  // The map can draw what this account saved or logged. Not an identity key: each
  // new picture would wake every identity reader in the other tabs.
  removeKey(local, LAST_MAP_PICTURE_KEY);
  removeKey(local, "pubmax:vibes-nights-wait");
  removePrefixed(local, [INVITE_RSVP_DEVICE_PREFIX, COMMENT_DRAFT_PREFIX, PLAN_OWNER_HOLD_PREFIX]);
  forgetOutingSteps();
  clearDeviceAccountSessionArtifacts(session);
  // A Night Profile mirrored off an account is that account's answer wearing a
  // device label. One typed on this device belongs to the device and stays.
  if (readDeviceNightProfileProvenance(local) === "account") {
    removeKey(local, NIGHT_PROFILE_DEVICE_KEY);
  }
}

/** Clear this tab's private artifacts without changing another tab's shared owner. */
export function clearDeviceAccountSessionArtifacts(session: SweepableStorage | null, preservePlan = false): void {
  endNightDirections();
  if (!preservePlan) removeKey(session, TAB_ACCOUNT_OWNER_KEY);
  for (const key of DEVICE_IDENTITY_SESSION_KEYS) {
    if (preservePlan && (key === PLAN_ONBOARDING_ALTERNATIVE_KEY || key === PLAN_OWNER_HOLD_KEY || PLAN_HANDOFF_SESSION_KEYS.some((item) => key === item))) continue;
    removeKey(session, key);
  }
  removePrefixed(session, preservePlan ? DEVICE_IDENTITY_SESSION_PREFIXES : [...DEVICE_IDENTITY_SESSION_PREFIXES, PLAN_OWNER_HOLD_PREFIX]);
  if (!preservePlan) forgetTabPlan(session);
  forgetTypedWork();
  announceSessionChange();
}

function forgetTypedWork(): void {
  noteTypedWork("plan", false);
  noteTypedWork("price", false);
}

function announceSessionChange(): void {
  sessionRevision += 1;
  for (const listener of [...sessionListeners]) listener();
}

// The account change at which a live account left this tab with a typed price in it.
let priceDepartedAt = -1;

export function clearDepartedTabSession(session: SweepableStorage | null, preservePlan = false): void {
  if (holdsTypedWork("price") || tabHoldsPriceDraft(session)) priceDepartedAt = readProviderAccountRevision();
  removePrefixed(session, [PLAN_INVITE_JOIN_HOLD_PREFIX]);
  clearDeviceAccountSessionArtifacts(session, preservePlan);
}

/**
 * Storage cleanup and mounted forms share this departure condition so private
 * inputs cannot outlive their account. This predicate performs no cleanup.
 * Clearing, retention and sign-in rules live in
 * docs/rules/lib-identity-accounts-and-sessions.md.
 */
export function liveAccountDeparted(
  previousUserId: string | null,
  nextUserId: string | null,
): boolean {
  return previousUserId !== null && previousUserId !== nextUserId;
}

/** How many times an account reached this page and found somebody else's Plan in it. */
export function readStrangerArrivals(): number {
  return strangerArrivals;
}

/** A guest's Plan in this tab: its request, its stops, an imported list, and whatever would resume or restore it. */
const GUEST_PLAN_SESSION_KEYS = [
  ...PLAN_HANDOFF_SESSION_KEYS, PLAN_SIGN_IN_KEY, PLAN_ACTION_RETURN_KEY, PLAN_ONBOARDING_ALTERNATIVE_KEY, PLAN_OWNER_HOLD_KEY, TAB_SIGN_IN_KEY,
] as const;
const GUEST_WORK_SESSION_KEYS = [HELD_PRICE_TAB_KEY, "pubmax:wild-round-rota:v1", "pubmax:referral-follow-handle"] as const;

/** Drops a guest's Plan and their other unfinished work before the account that reached this tab can read it. */
export function dropSomebodyElsesPlan(userId: string, local: SweepableStorage | null, session: SweepableStorage | null, openPage: boolean): boolean {
  if (!guestPlanIsSomebodyElses(local, session, userId)) return false;
  const kept = isGuestTabOf(session, userId) ? ownersOwnKeys(userId, local, session) : [];
  const hadPlan = tabStoresPlan(session, kept) || holdsUnstoredWork(session, "plan");
  if (hadPlan) writeTabNote(session, GUEST_PLAN_CLEARED_KEY, userId);
  dropGuestPlan(session, openPage, kept);
  return true;
}

/** What the device's owner left in this tab before a visitor used it. Every record here names them, or was never the visitor's to write. */
function ownersOwnKeys(owner: string, local: SweepableStorage | null, session: SweepableStorage | null): readonly string[] {
  const ownsTab = readKey(session, TAB_ACCOUNT_OWNER_KEY) === owner;
  return [
    PLAN_OWNER_HOLD_KEY, ...prefixedKeys(session, [PLAN_OWNER_HOLD_PREFIX]),
    ...(ownsTab ? [ASK_PLAN_DRAFT_STORAGE_KEY] : []),
    ...(readPubImportReview(session, owner) ? [PUB_IMPORT_REVIEW_KEY] : []),
    ...(olderPlanIsOf(session, owner) ? [PLAN_ONBOARDING_ALTERNATIVE_KEY] : []),
    ...(tabKeepsOwnerPlan(local, session, owner, ownsTab) ? PLAN_SESSION_KEYS : []),
  ];
}

function dropGuestPlan(session: SweepableStorage | null, openPage: boolean, kept: readonly string[] = []): void {
  if (openPage) strangerArrivals += 1;
  endNightDirections();
  for (const key of [...GUEST_PLAN_SESSION_KEYS, ...prefixedKeys(session, [PLAN_OWNER_HOLD_PREFIX])]) if (!kept.includes(key)) removeKey(session, key);
  if (tabHoldsPriceDraft(session)) {
    writeTabNote(session, GUEST_PRICE_CLEARED_KEY, "1");
    priceNoticeIsNew = true;
  }
  for (const key of GUEST_WORK_SESSION_KEYS) removeKey(session, key);
  removePrefixed(session, DEVICE_IDENTITY_SESSION_PREFIXES);
  forgetTabPlan(session);
  forgetTypedWork();
  announceSessionChange();
}

/**
 * The account that took the device since this tab had none. The stamp still names an owner whose session
 * ended by itself. That owner is back only when the browser stores their session, or the device changed hands since.
 */
export function arrivedDeviceOwner(local: SweepableStorage | null, session: SweepableStorage | null, storedUser: string | null): string | null {
  const owner = deviceAccountOwner(local);
  if (owner === null || !isGuestTabOf(session, owner)) return owner;
  return storedUser === owner || guestTabIsFromBefore(session, readKey(local, ACCOUNT_CHANGE_KEY)) ? owner : null;
}

/**
 * Another tab may have signed an account in while this one was closed, frozen or
 * still loading its session client. The owner stamp says so before the session does.
 * An account that has also signed out again leaves no owner, only a new change stamp.
 */
export function dropPlanOfDepartedGuest(local: SweepableStorage | null, session: SweepableStorage | null, openPage: boolean, storedUser: string | null = null): void {
  const owner = arrivedDeviceOwner(local, session, storedUser);
  if (owner) dropSomebodyElsesPlan(owner, local, session, openPage);
  else if (guestTabIsFromBefore(session, readKey(local, ACCOUNT_CHANGE_KEY))) {
    dropGuestPlan(session, openPage);
    markGuestTab(local, session);
  }
}

/** Whatever a signed-out tab holds from here on is a guest's, even in a tab the device's owner used before. */
export function markGuestTab(local: SweepableStorage | null, session: SweepableStorage | null, ended = false): void {
  noteGuestTab(session, readKey(local, DEVICE_ACCOUNT_OWNER_KEY), readKey(local, ACCOUNT_CHANGE_KEY), ended);
}

function noteAccountChange(local: WritableStorage | null): void {
  writeKey(local, ACCOUNT_CHANGE_KEY, `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
}

/** The account whose sign-in cleared a guest's Plan in this tab. Nobody else is told. */
export function guestPlanClearedFor(): string | null {
  return readTabNote(safeSessionStorage(), GUEST_PLAN_CLEARED_KEY);
}

export function forgetGuestPlanWasCleared(): void {
  removeKey(safeSessionStorage(), GUEST_PLAN_CLEARED_KEY);
}

// The account change at which the guest of this tab proved to be the account that arrived.
let guestProvedAt = -1;

/** The price form that was open through this account change holds the account's own typing, so it is not reset. */
export const guestKeepsOpenForm = (accountRevision: number): boolean => guestProvedAt === accountRevision;

// The account change that the bind last answered. A token refresh binds again with no account change, and resets no form.
let boundAt = -1;

/**
 * An account arrives in this tab. Notes the arrival when the open price form stays, and returns whether a typed price
 * goes: for an account that proved nothing, and when the tab could not store it, so no copy can come back.
 * An old stamp of another account, or of an account that no longer owns the device, keeps nothing: the sweep takes the draft,
 * also one behind a closed form. A price that the account before this one typed went when that account left, and is never kept.
 */
function typedPriceGoesAt(userId: string, local: SweepableStorage | null, session: SweepableStorage | null, tabOwner: string | null): boolean {
  const revision = readProviderAccountRevision();
  if (boundAt === revision) return false;
  boundAt = revision;
  const switched = priceDepartedAt === revision;
  const draftStays = tabOwner === null || (tabOwner === userId && readKey(local, DEVICE_ACCOUNT_OWNER_KEY) === userId);
  const stays = !switched && draftStays && guestProvedToBe(local, session, userId) && !holdsUnstoredWork(session, "price");
  if (stays) guestProvedAt = revision;
  return switched || (!stays && holdsTypedWork("price")) || (!draftStays && tabHoldsPriceDraft(session));
}

export function guestPriceWasCleared(): boolean {
  return readTabNote(safeSessionStorage(), GUEST_PRICE_CLEARED_KEY) !== null;
}

export function forgetGuestPriceWasCleared(): void {
  removeKey(safeSessionStorage(), GUEST_PRICE_CLEARED_KEY);
}

/**
 * Bind this device's cached identity to `userId`, clearing everything the
 * previous owner left when the two differ. Returns true when a clear happened,
 * so the caller can tell readers to re-read.
 *
 * An ABSENT stamp counts as a different owner: a handle nobody vouched for may
 * not act as this account. That costs one canonical read on the first sign-in
 * after this ships and is right every time after.
 */
export function bindDeviceAccountOwner(
  userId: string,
  local: SweepableStorage | null,
  session: SweepableStorage | null = null,
): boolean {
  if (!userId) return false;
  dropPlanCopiesOfOthers(local, userId);
  dropHeldPricesOfOthers(userId, local);
  // Read before the stamp: the tab that takes this copy removes it only after it wrote the stamp.
  const heldPlan = guestPlanFromLink(local, session, userId);
  const previousOwner = readKey(local, DEVICE_ACCOUNT_OWNER_KEY);
  const linkPlan = previousOwner === null || previousOwner === userId ? heldPlan : null;
  const tabOwner = readKey(session, TAB_ACCOUNT_OWNER_KEY);
  const typedPriceGoes = typedPriceGoesAt(userId, local, session, tabOwner);
  const guestDropped = dropSomebodyElsesPlan(userId, local, session, true);
  const priceNotice = unownedTabNotice(session, tabOwner, typedPriceGoes);
  const importedList = claimPubImportReview(session, userId);
  if (previousOwner === userId) {
    const guestSignedInHere = tabOwner === null && tabMadeSignIn(session, userId);
    const tabOwnerChanged = tabOwner !== null && tabOwner !== userId;
    if (tabOwnerChanged) clearDepartedTabSession(session);
    restorePriceNotice(session, priceNotice);
    removeKey(session, TAB_SIGN_IN_KEY);
    putBackPubImportReview(session, importedList);
    writeKey(session, TAB_ACCOUNT_OWNER_KEY, userId);
    const current = takeGuestPlanForSignIn(session, guestSignedInHere ? [userId, null] : [userId]);
    restoreGuestPlanAfterSignIn(linkPlan && { ...linkPlan, local: {} }, local, session, userId);
    // The copy of the list still names no owner.
    if (linkPlan) claimPubImportReview(session, userId);
    giveBackOwnerPlan(local, session, userId, current !== null || Object.keys(linkPlan?.session ?? {}).length > 0, tabOwner === userId, current?.local ?? linkPlan?.local, shownDeviceHalf(session));
    // Only now: a tab that hears of this without the copy then finds the owner back, and clears nothing.
    if (!linkPlan || linkPlan.opened) removeKey(local, PLAN_LINK_SIGN_IN_KEY);
    const wasGuest = current?.owner === null;
    // A pending Save must never send another Plan than the one this tab showed.
    const action = !wasGuest || putBackDeviceHalf(local, current.local) ? current?.action : undefined;
    // This tab's half is still here. The copied one may be from before another tab's answer.
    restoreGuestPlanAfterSignIn(current && { ...current, action, local: {}, session: {} }, local, session, userId);
    // The tab that opened the guest's link bound the device first.
    if (tabOwner === null) giveOlderPlan(session, userId);
    return tabOwnerChanged || guestDropped || wasGuest;
  }
  const bookmark = previousOwner === null ? readPubSave(local) : null;
  const lostCheckIns = readHeldCheckIns(local).filter((row) => row.status === "lost");
  const guestPlan = previousOwner === null && tabOwner === null ? takeGuestPlanForSignIn(session) : null;
  // Work typed as a guest stays with the guest who proved to be this account.
  const priceDrafts = tabOwner === null && !guestDropped && isGuestTab(session)
    ? prefixedKeys(session, [PINT_DROP_DRAFT_PREFIX]).map((key) => [key, readKey(session, key)] as const) : [];
  if (previousOwner !== null) {
    removePrefixed(local, [PLAN_INVITE_RSVP_DOOR_PREFIX, PLAN_SHORTLIST_VOTE_DOOR_PREFIX, ADD_LINK_DOOR_PREFIX, PUB_VISIT_DOOR_PREFIX]);
    removePrefixed(session, [PLAN_INVITE_JOIN_HOLD_PREFIX]);
  }
  clearDeviceAccountArtifacts(local, session, guestPlan?.local ?? linkPlan?.local ?? {});
  for (const [key, draft] of priceDrafts) if (draft !== null) writeKey(session, key, draft);
  restorePriceNotice(session, priceNotice);
  putBackPubImportReview(session, importedList);
  noteAccountChange(local);
  writeKey(local, DEVICE_ACCOUNT_OWNER_KEY, userId);
  // Only after the stamp: a tab that waits for this answer then finds the device already bound.
  if (!linkPlan || linkPlan.opened) removeKey(local, PLAN_LINK_SIGN_IN_KEY);
  if (lostCheckIns.length > 0) writeHeldCheckIns(local, lostCheckIns);
  if (bookmark?.owner === null) writeKey(local, PUB_SAVE_KEY, JSON.stringify(bookmark));
  restoreGuestPlanAfterSignIn(guestPlan ?? linkPlan, local, session, userId);
  if (linkPlan) claimPubImportReview(session, userId);
  writeKey(session, TAB_ACCOUNT_OWNER_KEY, userId);
  return true;
}

/**
 * Sign-out: the set goes, and so does the claim that anyone owns it. A tapped
 * invite reply waiting for sign-in survives the first sign-in, but not this:
 * the next person on the device never answers it.
 */
export function releaseDeviceAccountOwner(
  local: SweepableStorage | null,
  session: SweepableStorage | null = null,
): void {
  removeKey(local, PINT_DROP_SIGN_IN_HANDOFF_KEY);
  forgetHeldPrices(local);
  removePrefixed(local, [PLAN_INVITE_RSVP_DOOR_PREFIX, PLAN_SHORTLIST_VOTE_DOOR_PREFIX, ADD_LINK_DOOR_PREFIX, PUB_VISIT_DOOR_PREFIX]);
  removePrefixed(session, [PLAN_INVITE_JOIN_HOLD_PREFIX]);
  clearDeviceAccountArtifacts(local, session);
  // Sign-out runs this twice. Only the first one changes anything that other tabs hear of.
  if (readKey(local, DEVICE_ACCOUNT_OWNER_KEY) !== null) noteAccountChange(local);
  removeKey(local, DEVICE_ACCOUNT_OWNER_KEY);
  removeKey(local, LINK_SIGN_IN_KEY);
  forgetAttemptAddress(local, true);
  removeKey(local, PLAN_LINK_SIGN_IN_KEY);
  markGuestTab(local, session);
}

/** A pending operation must still own both this tab and the shared device when it finishes. */
export function planStorageAccess<K extends "crew" | "ask">(
  kind: K,
  session: WritableStorage | null = safeSessionStorage(),
  local: WritableStorage | null = safeLocalStorage(),
) {
  const account = readProviderAccountRevision();
  const revision = sessionRevision;
  const owner = deviceAccountOwner(local);
  const key = kind === "crew" ? LAST_CREW_STORAGE_KEY : ASK_PLAN_DRAFT_STORAGE_KEY;
  const storage = kind === "crew" ? local : session;
  const tab = readKey(session, TAB_ACCOUNT_OWNER_KEY);

  function sameSession() {
    if (account !== readProviderAccountRevision() || revision !== sessionRevision) return false;
    try {
      if (local && local.getItem(DEVICE_ACCOUNT_OWNER_KEY) !== owner) return false;
      if (session && session.getItem(TAB_ACCOUNT_OWNER_KEY) !== tab) return false;
      return true;
    } catch {
      return false;
    }
  }

  function canAccess() {
    if (!local || !session || !sameSession() || tab !== owner) return false;
    if (owner) return providerOwnsSession("supabase", owner);
    const state = readProviderAuthState("supabase");
    return kind === "ask" && (state === "signed-out" || state === "unresolved");
  }

  return {
    kind,
    owner,
    sameSession,
    canAccess,
    read: () => canAccess() ? readKey(storage, key) : null,
    write: (value: string) => {
      if (!canAccess() || !storage) return false;
      try {
        storage.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** A held draft stays in the tab until its owner returns. */
export function readTabOwnedAskPlanDraft(
  session: WritableStorage | null,
  viewerId: string | null | undefined,
  local: WritableStorage | null = safeLocalStorage(),
): { raw: string | null; held: boolean } {
  const access = planStorageAccess("ask", session, local);
  const tab = readKey(session, TAB_ACCOUNT_OWNER_KEY);
  const raw = tab === null || tab === viewerId ? access.read() : null;
  return { raw, held: !raw && Boolean(readKey(session, ASK_PLAN_DRAFT_STORAGE_KEY)) };
}

/** The account this device's cached identity was last stamped for. */
export function deviceAccountOwner(local: WritableStorage | null): string | null {
  const owner = readKey(local, DEVICE_ACCOUNT_OWNER_KEY);
  return owner ? owner : null;
}

/**
 * The nights and crawls here belong to an account that is not the one in front of us. A session that ended
 * by itself leaves its owner's stamp and records on the device. With no stamp they are the guest's own.
 */
export function deviceNightsAreSomebodyElses(local: WritableStorage | null, userId: string | null): boolean {
  const owner = deviceAccountOwner(local);
  return owner !== null && owner !== userId;
}

/** Nobody is signed in here: the ordinary Plan keys now belong to a visitor. */
export function setAsideDeviceOwnerPlan(local: WritableStorage | null, session: WritableStorage | null, ended = false): void {
  setAsideOwnerPlan(local, session, deviceAccountOwner(local), readKey(session, TAB_ACCOUNT_OWNER_KEY) !== null, readKey(local, ACCOUNT_CHANGE_KEY), ended);
}

/** Another tab exchanged the owner's Plan and the one in front. */
export function settleOwnerPlanSave(local: WritableStorage | null, session: WritableStorage | null): void {
  const owner = deviceAccountOwner(local);
  settleLateSave(local, session, owner !== null && readKey(session, TAB_ACCOUNT_OWNER_KEY) === owner);
}

/** Another tab can change the shared owner before this tab's provider catches up. */
export function captureDeviceAccount(
  local: WritableStorage | null,
  session: WritableStorage | null,
): () => boolean {
  if (!local) return () => true;
  const owner = deviceAccountOwner(local);
  const tabOwner = readKey(session, TAB_ACCOUNT_OWNER_KEY);
  const staleTab = tabOwner !== null && tabOwner !== owner;
  const staleSession = readProviderAuthState("supabase") === "authenticated" &&
    !providerOwnsSession("supabase", owner);
  return () => !staleTab && !staleSession && deviceAccountOwner(local) === owner;
}

/** Announce a device-identity change to same-tab readers. */
export function emitDeviceIdentityChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(DEVICE_IDENTITY_CHANGED_EVENT));
}

const DEVICE_IDENTITY_STORAGE_KEYS: ReadonlySet<string> = new Set([
  DEVICE_ACCOUNT_OWNER_KEY,
  ...DEVICE_IDENTITY_LOCAL_KEYS,
  ...DEVICE_IDENTITY_SESSION_KEYS,
]);

/**
 * True when a cross-tab `storage` event touched the identity set: one of its
 * keys, the owner stamp, or a whole-storage `clear()` (a null key). An event
 * that names no key at all is read as a clear, because it cannot prove it left
 * the set alone.
 *
 * Any other tab writes storage all the time - the auth client's lock and token
 * refresh, the device session list, a composer draft. Those are not an identity
 * change, and treating them as one made every reader re-ask who this is: /social
 * dropped its access answer and closed an open composer the moment a second tab
 * opened.
 */
function isDeviceIdentityStorageEvent(event: { key?: string | null }): boolean {
  return typeof event.key !== "string" || DEVICE_IDENTITY_STORAGE_KEYS.has(event.key);
}

/** Subscribe to same-tab writes plus cross-tab `storage` events on the identity set. */
export function subscribeDeviceIdentity(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => onChange();
  const storageHandler = (event: StorageEvent) => {
    if (isDeviceIdentityStorageEvent(event)) onChange();
  };
  window.addEventListener(DEVICE_IDENTITY_CHANGED_EVENT, handler);
  window.addEventListener("storage", storageHandler);
  return () => {
    window.removeEventListener(DEVICE_IDENTITY_CHANGED_EVENT, handler);
    window.removeEventListener("storage", storageHandler);
  };
}
