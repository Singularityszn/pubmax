import { TAB_VIEW_KEY } from "@/lib/mapLocationExposure";
import { ADD_LINK_DOOR_PREFIX } from "@/lib/addLinkToken";
import { providerOwnsSession, readProviderAuthState } from "@/lib/authProviderRevision";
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
import { PLAN_INVITE_JOIN_HOLD_PREFIX } from "@/lib/planInviteJoinHold";
import { INVITE_RSVP_DEVICE_PREFIX } from "@/lib/planInvite";
import { PLAN_INVITE_RSVP_DOOR_PREFIX } from "@/lib/planInviteRsvpReturn";
import { PLAN_SHORTLIST_VOTE_DOOR_PREFIX, PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import { COMMENT_DRAFT_PREFIX } from "@/lib/socialDrafts";
import { showLegRouteOnMap } from "@/lib/legRouteOnMap";
import { forgetOutingSteps } from "@/lib/outingStepsSession";
import { PLAN_ONBOARDING_ALTERNATIVE_KEY } from "@/lib/planDraftStorage";
import { PLAN_ACTION_RETURN_KEY, PLAN_SIGN_IN_KEY, PUB_IMPORT_REVIEW_KEY, takeGuestPlanForSignIn, restoreGuestPlanAfterSignIn } from "@/lib/planSignIn";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";

/** Which account the device-cached identity artifacts below belong to. */
export const DEVICE_ACCOUNT_OWNER_KEY = "pubmax_account_owner";
export const LAST_CREW_STORAGE_KEY = "pubmax-last-crew-v1";
export const NEAR_DRINK_FILTERS_KEY = "pubmax:near-drink:v1";
const TAB_ACCOUNT_OWNER_KEY = "pubmax:tab-account-owner:v1";
const DEVICE_OWNER_AWAY_KEY = "pubmax:account-owner-away:v1";

/** Same-tab notice that the device identity set changed under a reader. */
export const DEVICE_IDENTITY_CHANGED_EVENT = "pubmax:device-identity-changed";

/**
 * Every localStorage artifact that speaks for the signed-in account. A key
 * belongs here when reading it could make the app name, route, or act as a
 * person - not merely when it is a preference the account happens to hold.
 */
export const DEVICE_IDENTITY_LOCAL_KEYS = [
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
  // The host name the plan composer remembers prints on every share card.
  "pubmax:plan-host-name:v1",
  "pubmaxx:plan-route-draft:v1",
  "pubmax:plan-route-draft:v2",
  "pubmax:plan-intake:v1",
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
  // The group chat each plan was sent to (lib/planChatSent.ts).
  "pubmax:plan-chat-sent:v1",
] as const;

/** The sessionStorage half of the same set. */
export const DEVICE_IDENTITY_SESSION_KEYS = [
  TAB_VIEW_KEY,
  PLANNING_INTENT_STORAGE_KEY,
  PLAN_SIGN_IN_KEY,
  PLAN_ACTION_RETURN_KEY,
  PUB_IMPORT_REVIEW_KEY,
  "pubmaxx:plan-draft:v1",
  "pubmax:plan-draft:v2",
  PLAN_ONBOARDING_ALTERNATIVE_KEY,
  // Private turn orders for this account's Rounds, kept only in this tab.
  "pubmax:wild-round-rota:v1",
  // Who a referral asked the arriving account to follow back.
  "pubmax:referral-follow-handle",
  // The one-shot arrival greeting names a person.
  "pubmax:arrival-welcome:v1",
  "pubmaxx:price-mission-dismiss:v1",
  "pubmax:ask-plan-draft:v1",
] as const;

const DEVICE_IDENTITY_SESSION_PREFIXES = ["pubmax:map-spots:v1:guest:", "pubmax_pint_drop_draft:", COMMENT_DRAFT_PREFIX] as const;

let sessionRevision = 0;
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

function removePrefixed(storage: SweepableStorage | null, prefixes: readonly string[]): void {
  const prefixed: string[] = [];
  try {
    const length = storage?.length ?? 0;
    for (let index = 0; index < length; index += 1) {
      const key = storage?.key?.(index);
      if (key && prefixes.some((prefix) => key.startsWith(prefix))) prefixed.push(key);
    }
  } catch {}
  for (const key of prefixed) removeKey(storage, key);
}

function removeKey(storage: WritableStorage | null, key: string): void {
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
): void {
  for (const key of DEVICE_IDENTITY_LOCAL_KEYS) removeKey(local, key);
  removeKey(local, LAST_CREW_STORAGE_KEY);
  removePrefixed(local, [INVITE_RSVP_DEVICE_PREFIX, COMMENT_DRAFT_PREFIX]);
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
  showLegRouteOnMap(null);
  if (!preservePlan) removeKey(session, TAB_ACCOUNT_OWNER_KEY);
  for (const key of DEVICE_IDENTITY_SESSION_KEYS) {
    if (preservePlan && [PUB_IMPORT_REVIEW_KEY, "pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2", PLAN_ONBOARDING_ALTERNATIVE_KEY, "pubmax:ask-plan-draft:v1", PLANNING_INTENT_STORAGE_KEY].includes(key)) continue;
    removeKey(session, key);
  }
  removePrefixed(session, DEVICE_IDENTITY_SESSION_PREFIXES);
  sessionRevision += 1;
  for (const listener of [...sessionListeners]) listener();
}

export function clearDepartedTabSession(session: SweepableStorage | null, preservePlan = false): void {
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
  removeKey(local, DEVICE_OWNER_AWAY_KEY);
  const previousOwner = readKey(local, DEVICE_ACCOUNT_OWNER_KEY);
  const tabOwner = readKey(session, TAB_ACCOUNT_OWNER_KEY);
  if (previousOwner === userId) {
    const tabOwnerChanged = tabOwner !== null && tabOwner !== userId;
    if (tabOwnerChanged) clearDepartedTabSession(session);
    writeKey(session, TAB_ACCOUNT_OWNER_KEY, userId);
    restoreGuestPlanAfterSignIn(takeGuestPlanForSignIn(local, session, userId), local, session, userId);
    return tabOwnerChanged;
  }
  const bookmark = previousOwner === null ? readPubSave(local) : null;
  const guestPlan = previousOwner === null ? takeGuestPlanForSignIn(local, session) : null;
  if (previousOwner !== null) {
    removePrefixed(local, [PLAN_INVITE_RSVP_DOOR_PREFIX, PLAN_SHORTLIST_VOTE_DOOR_PREFIX, ADD_LINK_DOOR_PREFIX, PUB_VISIT_DOOR_PREFIX]);
    removePrefixed(session, [PLAN_INVITE_JOIN_HOLD_PREFIX]);
  }
  clearDeviceAccountArtifacts(local, session);
  writeKey(local, DEVICE_ACCOUNT_OWNER_KEY, userId);
  if (bookmark?.owner === null) writeKey(local, PUB_SAVE_KEY, JSON.stringify(bookmark));
  restoreGuestPlanAfterSignIn(guestPlan, local, session, userId);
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
  removePrefixed(local, [PLAN_INVITE_RSVP_DOOR_PREFIX, PLAN_SHORTLIST_VOTE_DOOR_PREFIX, ADD_LINK_DOOR_PREFIX, PUB_VISIT_DOOR_PREFIX]);
  removePrefixed(session, [PLAN_INVITE_JOIN_HOLD_PREFIX]);
  clearDeviceAccountArtifacts(local, session);
  removeKey(local, DEVICE_ACCOUNT_OWNER_KEY);
  removeKey(local, DEVICE_OWNER_AWAY_KEY);
}

/**
 * A Pal request kept across a lost session (#3723) is read into view only by
 * the account that owns this tab. An unstamped tab holds a guest's own request.
 * `viewerId` is undefined until identity resolves. `held` means the request
 * waits in the tab for its owner: the caller must leave it in place.
 */
export function readTabOwnedAskPlanDraft(
  session: WritableStorage | null,
  viewerId: string | null | undefined,
): { raw: string | null; held: boolean } {
  const raw = readKey(session, ASK_PLAN_DRAFT_STORAGE_KEY);
  if (!raw) return { raw: null, held: false };
  const owner = readKey(session, TAB_ACCOUNT_OWNER_KEY);
  return owner === null || owner === viewerId ? { raw, held: false } : { raw: null, held: true };
}

/** The account this device's cached identity was last stamped for. */
export function deviceAccountOwner(local: WritableStorage | null): string | null {
  const owner = readKey(local, DEVICE_ACCOUNT_OWNER_KEY);
  return owner ? owner : null;
}

/** Records when the owner's session was first seen to have ended. */
export function markDeviceOwnerAway(local: WritableStorage | null): void {
  if (!deviceAccountOwner(local) || readKey(local, DEVICE_OWNER_AWAY_KEY)) return;
  writeKey(local, DEVICE_OWNER_AWAY_KEY, String(Date.now()));
}

/**
 * When the owner left this device, or null when nobody owns it. An owner with
 * no recorded departure still owns everything stored up to this read.
 */
export function deviceOwnerAwaySince(local: WritableStorage | null): number | null {
  if (!deviceAccountOwner(local)) return null;
  return Number(readKey(local, DEVICE_OWNER_AWAY_KEY)) || Date.now();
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
  try {
    window.dispatchEvent(new Event(DEVICE_IDENTITY_CHANGED_EVENT));
  } catch {
    // Older engines without an Event constructor still keep the storage write.
  }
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
