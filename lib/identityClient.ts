import type { Session } from "@supabase/supabase-js";

import {
  accountBoundFetch,
  captureAccountAuth,
  type AccountBoundRequest,
} from "@/lib/accountBoundFetch";
import { safePalChatReturnTo, safePintDropDoorReturnTo, safePlanComposerReturnTo, safeSocialReturnTo } from "@/lib/accountClaimReturnTo";
import { safePriceContributionReturnTo } from "@/lib/priceContributionIntent";
import { HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";
import { isBusinessPath } from "@/lib/businessRoute";
import { safeInviteReturnTo } from "@/lib/inviteReturnTo";
import {
  deviceAccountOwner,
  emitDeviceIdentityChanged,
} from "@/lib/deviceAccountIdentity";
import {
  CURRENT_IDENTITY_PATH,
  keepCurrentIdentityReadDuring,
  readCurrentIdentity,
} from "@/lib/currentIdentityRead";
import { discardBody } from "@/lib/responseBody";
import { normalizeHandle } from "@/lib/profileHandle";
import { planActionDefersHandleClaim, safePlanActionReturnTo } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";
import { clearClaimedRoundAnonymousHandle } from "@/lib/roundRequest";
import { safePlanShortlistVoteReturnTo } from "@/lib/planShortlistVoteReturn";
import { safePlanInviteRsvpReturnTo } from "@/lib/planInviteRsvpReturn";
import { safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { safePriceAlertReturnTo } from "@/lib/priceAlertIntent";
import { safePubSectionReturnTo } from "@/lib/pubSectionReturn";
import { safePubVisitReturnTo } from "@/lib/pubVisitReturn";

import {
  IDENTITY_HANDLE_CHANGED_EVENT,
  type IdentityHandleChangedDetail,
  type CanonicalIdentityResolution,
} from "@/lib/identitySignals";
export {
  IDENTITY_HANDLE_CHANGED_EVENT,
  identityHandleForOwner,
  type IdentityHandleChangedDetail,
  type CanonicalIdentityResolution,
} from "@/lib/identitySignals";

export function emitIdentityHandleChanged(
  detail: IdentityHandleChangedDetail,
): void {
  if (typeof window === "undefined") return;
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {}
  clearClaimedRoundAnonymousHandle(detail.handle, storage);
  window.dispatchEvent(
    new CustomEvent(IDENTITY_HANDLE_CHANGED_EVENT, { detail }),
  );
}

// App-wide device-handle convention shared with the composers and /u/you.
const DEVICE_HANDLE_KEY = "pubmax_handle";

/**
 * Write the server-owned handle onto this device. Fresh browsers after sign-in
 * have no local handle yet; without this write the claim form and local
 * composers act as if the account were handle-less.
 *
 * The write announces itself: readers that mounted before the canonical answer
 * landed (the You tab, the composers) subscribe to the cross-tab `storage`
 * event, which a same-tab write never fires. Without the notice the tab bar
 * kept the handle it read at mount, which is how a stale answer survived a
 * whole session and only a full page load ever corrected it.
 *
 * Only a CHANGE announces itself, as a `storage` event does. The canonical read
 * runs again on every auth event, and another tab signing in to the same
 * account is one; a notice for the same handle made every reader re-ask who
 * this is, and /social closed an open composer while it waited.
 */
export function syncDeviceHandle(
  storage: Pick<Storage, "getItem" | "setItem"> | null | undefined,
  handle: string,
): void {
  const normalised = normalizeHandle(handle);
  if (!storage || !normalised) return;
  try {
    if (storage.getItem(DEVICE_HANDLE_KEY) === normalised) return;
    storage.setItem(DEVICE_HANDLE_KEY, normalised);
  } catch {
    // Account ownership is durable even when browser storage is blocked.
    return;
  }
  emitDeviceIdentityChanged();
}

/** Read the device-local handle, or "" when absent or unreadable. */
function readStoredDeviceHandle(
  storage: Pick<Storage, "getItem"> | null | undefined,
): string {
  if (!storage) return "";
  try {
    return normalizeHandle(storage.getItem(DEVICE_HANDLE_KEY) ?? "");
  } catch {
    return "";
  }
}

async function readUnshared(
  auth: NonNullable<ReturnType<typeof captureAccountAuth>>,
  request: AccountBoundRequest,
) {
  const response = await accountBoundFetch(auth, CURRENT_IDENTITY_PATH, {}, request);
  if (!response.ok) {
    discardBody(response);
    return { ok: false as const, body: null };
  }
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  return { ok: true as const, body };
}

export async function resolveCanonicalIdentity(
  expectedUserId: string,
  session: Pick<Session, "access_token" | "user"> | null,
  storage: Pick<Storage, "getItem" | "removeItem" | "setItem"> | null,
  request?: AccountBoundRequest,
  current: () => boolean = () => true,
): Promise<CanonicalIdentityResolution> {
  if (!current()) return { ok: false };
  const auth = captureAccountAuth(expectedUserId, session);
  if (!auth) return { ok: false };
  // The page's own read is shared with every other surface that asks who this
  // is (lib/currentIdentityRead.ts). A caller that injects its own transport is
  // asking about THAT transport, so it is never joined to the shared read.
  const answer = request
    ? await readUnshared(auth, request)
    : await readCurrentIdentity(auth.userId, () =>
        accountBoundFetch(auth, CURRENT_IDENTITY_PATH, {}, fetch),
      );
  // A captured account can lose ownership while its remote identity read waits.
  if (!answer.ok || !current()) return { ok: false };
  const body = answer.body as { handle?: unknown } | null;
  if (body?.handle === null) return { ok: true, identity: null };
  if (typeof body?.handle !== "string") return { ok: false };
  const handle = normalizeHandle(body.handle);
  if (!handle) return { ok: false };
  clearClaimedRoundAnonymousHandle(handle, storage);
  keepCurrentIdentityReadDuring(() => syncDeviceHandle(storage, handle));
  return {
    ok: true,
    identity: { ownerId: auth.userId, handle },
  };
}

/**
 * Post-callback routing normally sends a new session without a claimed handle
 * to /u/you. `lib/planSignIn.ts` owns the Plan action deferral exception.
 * Only a destination accepted by the return-path validators survives the claim.
 * The one-pub destination checks the device's tap
 * before it joins.
 * Returns the destination path, or null to stay put. Never bounces the user on
 * doubt: a device handle THIS ACCOUNT owns means /u/you would redirect back out.
 * A failed or unreadable server answer is not evidence the account has no handle.
 * When the server already owns a handle, sync it onto this device before
 * staying put.
 *
 * The device-handle shortcut is gated on the owner stamp because an unstamped
 * or foreign handle is the previous account's: taking it as proof suppressed
 * the canonical read AND the claim step, so a second account browsed the whole
 * app under the first one's name and was never offered a handle of its own.
 */
export async function handleClaimRouteAfterSignIn(
  session: Pick<Session, "access_token" | "user"> | null,
  landedUrl: string,
  storage: Pick<Storage, "getItem" | "removeItem" | "setItem"> | null,
  request: AccountBoundRequest = fetch,
  current: () => boolean = () => true,
): Promise<string | null> {
  if (!current()) return null;
  const userId = session?.user?.id;
  if (!userId) return null;
  let returnTo: string | null;
  try {
    const landed = new URL(landedUrl, "https://pubmax.invalid");
    if (planActionDefersHandleClaim(safeSessionStorage(), userId)) return null;
    const section = safePubSectionReturnTo(`${landed.pathname}${landed.search}${landed.hash}`);
    if (landed.hash && !section) return null;
    // A pub owner claims a pub, not a handle.
    if (landed.pathname === HANDLE_CLAIM_NEXT || isBusinessPath(landed.pathname)) return null;
    const destination = `${landed.pathname}${landed.search}`;
    returnTo = section
      ?? safeInviteReturnTo(destination)
      ?? safePintDropDoorReturnTo(destination)
      ?? safePriceContributionReturnTo(destination)
      ?? safePriceAlertReturnTo(destination)
      ?? safePubVisitReturnTo(destination)
      ?? safePubSaveReturnTo(destination)
      ?? safeSocialReturnTo(destination)
      ?? safePalChatReturnTo(destination)
      ?? safePlanComposerReturnTo(destination)
      ?? safePlanActionReturnTo(destination)
      ?? safePlanShortlistVoteReturnTo(destination)
      ?? safePlanInviteRsvpReturnTo(destination);
  } catch {
    return null;
  }
  try {
    if (
      storage &&
      deviceAccountOwner(storage) === userId &&
      readStoredDeviceHandle(storage)
    ) {
      return null;
    }
  } catch {
    // Unreadable storage answers nothing; the server read below decides.
  }
  const resolution = await resolveCanonicalIdentity(
    userId,
    session,
    storage,
    request,
    current,
  ).catch(() => null);
  if (!current() || !resolution?.ok || resolution.identity) return null;
  return returnTo ? `${HANDLE_CLAIM_NEXT}?returnTo=${encodeURIComponent(returnTo)}` : HANDLE_CLAIM_NEXT;
}
