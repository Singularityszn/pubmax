"use client";

// App-wide auth context. Holds the current Supabase session/user (or null) and
// exposes Google, Apple, Microsoft, passwordless email, and sign-out actions. Additive only:
// anonymous browsing is unaffected - nothing here gates a route or blocks a
// render. A signed-in session establishes identity for account-owned actions.
//
// React 19 note: `react-hooks/set-state-in-effect` is an ERROR here, so we never
// call setState synchronously in the effect body. The effect only SUBSCRIBES
// (getSession + onAuthStateChange); every setState fires from an async callback
// or an event handler, and the subscription is torn down on cleanup.
//
// Account onboarding owns handle selection after sign-in. Provider email and
// browser-local handles are never promoted to account identity automatically.

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Route } from "next";
import nextDynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import type { Session, User } from "@supabase/supabase-js";

import AuthAccountBannedNotice from "@/components/auth/AuthAccountBannedNotice";
import { useOwnerPlanHold } from "@/components/auth/useOwnerPlanHold";
import { useUnconfirmedSignOut } from "@/components/auth/useUnconfirmedSignOut";
import { afterGuestPlanCheck, guestPlanCheckedFirst } from "@/lib/guestPlanCheck";
import { addressHash, tabMadeSignIn } from "@/lib/guestPlanProof";
import IdentityNudge from "@/components/identity/IdentityNudge";
import { LOGIN_ADD_ACCOUNT_PARAM, markArrival, parseAddAccount, takeChosenIntent } from "@/lib/arrivalWelcome";
import { forgetCurrentIdentityRead } from "@/lib/currentIdentityRead";
import { oauthOpensInSystemBrowser, openOAuthInSystemBrowser } from "@/lib/nativeOAuth";
import { activateNativeEmailLinks, readNativeEmailCallback } from "@/lib/nativeEmailLinks";
import { completeNativeEmailLink, discardNativeEmailAttempt, nativeEmailAuthConfig, prepareNativeEmailReceipt, requestNativeEmailLink } from "@/lib/nativeEmailAuth";
import { readNativeEmailReceipt, removeNativeEmailReceipt } from "@/lib/nativeEmailPkce";
import { startNativePushSession } from "@/lib/nativePush";
import { nativePlatform } from "@/lib/nativePlatform";
import { completeNativeIOSOAuth } from "@/lib/nativeIOSOAuth";
import {
  keepAppleSignInToken,
  markAppleSignInAttempt,
  webSignInProvider,
} from "@/lib/appleSignInToken";
import { cancelNativeAuthSession, createNativeAuthLifetime, nativeAuthSessionAvailable } from "@/lib/nativeAuthSession";
import {
  accountComposerAuth,
  captureAccountAuth,
  rejectAccountAuth,
  sameAccountAuth,
  type AccountAuthSnapshot,
} from "@/lib/accountBoundFetch";
import { trackEvent } from "@/lib/analytics";
import { messageNotificationSessionFromToken } from "@/lib/messageNotificationSession";
import { beginPlanPushDeparture, forgetDeletedAccountPlanPush, planPushEnabled, releasePlanPush, startPlanPushSession } from "@/lib/planPushRegistration";
import { releaseMessagePush } from "@/lib/messageNotificationLifecycle";
import { restoreMessagePushAccount } from "@/lib/messageNotificationClient";
import { stopLiveLocationBeforeAccountDeparture } from "@/lib/liveLocationDeparture";
import { isUserSignUp } from "@/lib/userSignedUp";
import {
  authCallbackConfirmationLabel,
  clearLegacyPkceVerifiers,
  fetchAuthCallbackUser,
  prepareAuthCallbackSession,
  type AuthCallbackSessionResult,
  type PreparedAuthCallbackSession,
} from "@/lib/authCallbackClient";
import { captureRecoverySessionBaseline, discardCancelledNativeSessionInstallation, ensureSupabaseBrowser, ensureSupabaseBrowserForSession, finishNativeSessionInstallation, hasStoredBrowserSession, ignoreStaleRecoverySessionEvent, installNativeSession, installResumedSession, isAuthConfigured, nativeSessionInstallationPending, sessionInstallationInFlight } from "@/lib/authClient";
import { authClientTurn, type AuthClientTurn } from "@/lib/authClientTurn";
import { markPubmaxTiming } from "@/lib/performanceMarks";
import { loadAuthClientWithRetry } from "@/lib/authClientLoad";
import { requestDeploymentSkewCheck } from "@/lib/deploymentSkewRecovery";
import {
  guardSocialAuthProvider,
  loadSocialAuthProviders,
  NO_SOCIAL_AUTH_PROVIDERS,
  type AuthStartResult,
  type SocialAuthProviderAvailability,
} from "@/lib/authProviderAvailability";
import { createAuthSessionTransitionTracker, mayChangeIdentity, repeatsInstalledSession } from "@/lib/authSessionTransition";
import {
  bindDeviceAccountOwner,
  clearDepartedTabSession,
  deviceAccountOwner,
  emitDeviceIdentityChanged,
  liveAccountDeparted,
  PLAN_HOST_NAME_KEY,
  releaseDeviceAccountOwner,
} from "@/lib/deviceAccountIdentity";
import { claimHeldPrices, heldPriceTicket } from "@/lib/heldPrice";
import { confirmPubVisit } from "@/lib/pubVisitReturn";
import { PINT_DROP_SIGN_IN_HANDOFF_KEY } from "@/lib/pintDropSignInKeys";
import { clearPersistedPlanDrafts, clearPlanIntakeDraft } from "@/lib/planDraftStorage";
import {
  emitDeviceAccountSessionsChanged,
  nextSignedInDeviceAccount,
  readDeviceAccounts,
  rememberDeviceAccount,
} from "@/lib/deviceAccountSessions";
import {
  activateDeviceAccount,
  browserDeviceAccountSwitchDeps,
  mintSessionFromRefreshToken,
  type DeviceAccountSwitchOutcome,
} from "@/lib/deviceAccountSwitch";
import {
  AUTH_RETURN_FRAGMENT_RESTORED_EVENT,
  beginCanonicalAuthAttempt,
  defaultEmailAuthNext,
  hasPendingAuthAttempt,
  scrubAuthCallback,
  safeAuthNext,
  type CanonicalAuthAttemptStart,
  type AuthCallbackAttempt,
  type CapturedAuthCallback,
} from "@/lib/authRedirect";
import { authedActionFetch, publishAuthActionState } from "@/lib/authedFetch";
import { normalizeHandle } from "@/lib/profileHandle";
import {
  claimSignupReferralFromAuthCallback,
  withReferralSignupProof,
} from "@/lib/referralClaimClient";
import {
  IDENTITY_HANDLE_CHANGED_EVENT,
  identityHandleForOwner,
  type IdentityHandleChangedDetail,
} from "@/lib/identitySignals";
import {
  AUTH_SESSION_BOOTSTRAP_TIMEOUT_MS,
  bootstrapAuthSession,
} from "@/lib/authSessionBootstrap";
import { waitForNativeEmailReadiness } from "@/lib/nativeEmailReadiness";
import {
  fetchResumeHint,
  redeemPersistedSession,
  requestResumeLink,
  type ResumeHint,
} from "@/lib/authSessionResumeClient";
import { browserResumePersistence } from "@/lib/authResumePersistence";
import { dropSessionAside } from "@/lib/browserSessionStore";
import { beginSignOut, forgetDepartedAccounts, leaveBrowserSession } from "@/lib/signOutDeparture";
import { authAccountBanMessageFromError } from "@/lib/authAccountBan";
import { subscribeToReconnectRecovery } from "@/lib/useReconnectRecovery";
import { requestMagicLink, type MagicLinkResult } from "@/lib/passwordlessAuth";
import {
  readProviderAccountSignal,
  readProviderAuthState,
  readProviderIdentityRevision,
  resolveSupabaseAuthState,
  setProviderAuthState,
  setProviderIdentity,
  subscribeProviderIdentityRevision,
} from "@/lib/authProviderRevision";
import {
  AuthContext,
  type AuthContextValue,
  type CancelAuthAttemptOptions,
  type SignOutScope,
} from "@/components/auth/authContext";
import {
  browserLocalStorage,
  browserLockManager,
  browserSessionStorage,
  cancelBrowserAuthAttempt,
  releaseBrowserAuthAttempt,
  scrubLingeringBrowserAuthCallback,
} from "@/components/auth/browserAuthAttempt";

export type { AuthContextValue, SignOutScope } from "@/components/auth/authContext";
export { useAuth } from "@/components/auth/authContext";

// Two of the account overlays this provider hosts render nothing without a
// signed-in user, and this provider rides the root shell on every route.
// Imported eagerly they put the handle-claim form and the founders' welcome in
// front of every anonymous page. Each is its own chunk now, mounted only once a
// user exists, so a stranger never downloads them and nothing a signed-in
// reader sees moves: both already waited on the session before drawing.
//
// IdentityNudge stays eager on purpose. Its first-paint grace starts when it
// mounts, so mounting it late would hold a nudge the reader just armed.
const AccountActivity = nextDynamic(() => import("@/components/auth/AccountActivity"), { ssr: false });
const ArrivalWelcome = nextDynamic(() => import("@/components/auth/ArrivalWelcome"), {
  ssr: false,
});
const AccountOnboarding = nextDynamic(
  () => import("@/components/identity/AccountOnboarding"),
  { ssr: false },
);

const AUTH_CALLBACK_ERROR_MESSAGE =
  "Couldn't sign you in. The link may have expired. Try again.";
const AUTH_STATE_UNCONFIRMED_MESSAGE = "Couldn't check your sign-in. Try again.";
// An obsolete start cannot publish a sent claim or an alert.
const NATIVE_EMAIL_SUPERSEDED: MagicLinkResult = { status: "cancelled", message: "" };
// The native sheet reports a closed sheet and a provider failure the same way.
const AUTH_PROVIDER_INCOMPLETE_MESSAGE = "Sign-in didn't finish. Try again.";

function signedInAsMessage(user: User): string {
  const address = authCallbackConfirmationLabel({
    id: user.id,
    email: user.email,
    emailConfirmedAt: user.email_confirmed_at,
  });
  return address ? `Signed in as ${address}.` : "Signed in.";
}

function rememberAccountHandle(userId: string, handle: string | null): void {
  if (!handle) return;
  rememberDeviceAccount(
    browserLocalStorage(),
    { userId, handle },
    Date.now(),
  );
  emitDeviceAccountSessionsChanged();
}

async function prepareAuthCallback(
  currentUrl: string,
  requestedNext?: string,
  replacePendingAttemptIfCurrent?: () => boolean,
  email?: string,
): Promise<CanonicalAuthAttemptStart> {
  const attempt = await beginCanonicalAuthAttempt(
    currentUrl,
    requestedNext,
    {
      persistentStorage: browserLocalStorage(),
      tabStorage: browserSessionStorage(),
      cryptoProvider: globalThis.crypto,
      lockManager: browserLockManager(),
      replacePendingAttemptIfCurrent, priceDraft: heldPriceTicket(), address: await addressHash(email),
    },
    (url) => window.location.assign(url),
  );
  if (!attempt.ok) return attempt;
  return withReferralSignupProof(attempt, currentUrl, fetch);
}

/** How far a sign-out reaches: this account, or every account on this device. */
// SignOutScope and AuthContextValue live in authContext.tsx for a thin import
// path off the map shell chunk.

/**
 * A canonical read distinguishes pending, unavailable, and resolved identity.
 * Only a resolved answer can establish that the account has no handle.
 */
type CanonicalIdentityState =
  | Readonly<{ status: "unknown" | "unavailable" }>
  | Readonly<{ status: "resolved"; identity: IdentityHandleChangedDetail | null }>;

const UNKNOWN_IDENTITY: CanonicalIdentityState = { status: "unknown" };
const NOBODY_IDENTITY: CanonicalIdentityState = {
  status: "resolved",
  identity: null,
};

// The provider settles while a page below may still wait for its code. A
// context change at urgent priority makes React discard that page's server HTML
// and render it again. So the first change is deferred: React commits it only
// after every waiting page has hydrated. Every later change is urgent, because
// a deferred account change lets one commit show the departed account while the
// live store already names the new one.
function useDeferredFirstChange<T>(value: T): T {
  const [mountedValue] = useState(value);
  const deferredValue = useDeferredValue(value);
  return deferredValue === mountedValue ? deferredValue : value;
}

export function AuthProvider({
  children,
}: {
  children?: ReactNode;
}): React.JSX.Element {
  const router = useRouter();
  const pathname = usePathname();
  const pendingClientTurn = useRef<AuthClientTurn | null>(null);
  const accountRevision = useSyncExternalStore(
    subscribeProviderIdentityRevision,
    readProviderIdentityRevision,
    () => 0,
  );
  const providerAccountSignal = readProviderAccountSignal();
  const [session, setSession] = useState<Session | null>(null);
  const installedSession = useRef<Session | null>(null);
  // Who the app may say this is. "unknown" is not "nobody": a signed-in account
  // whose canonical handle has not come back yet must render neutral rather
  // than fall back to whatever the device had cached, because that cache is
  // exactly what belonged to the account before this one.
  const [canonicalIdentityState, setCanonicalIdentityState] =
    useState<CanonicalIdentityState>(UNKNOWN_IDENTITY);
  const [identityReadAttempt, setIdentityReadAttempt] = useState(0);
  const identityReadRevision = useRef(0);
  const retrySessionRead = useRef<(() => void) | null>(null);
  const retryIdentity = useCallback(() => {
    if (readProviderAuthState("supabase") === "unavailable") {
      retrySessionRead.current?.();
      return;
    }
    identityReadRevision.current += 1;
    forgetCurrentIdentityRead();
    setCanonicalIdentityState(UNKNOWN_IDENTITY);
    setIdentityReadAttempt((attempt) => attempt + 1);
  }, []);
  // Session restore only applies when Supabase public env is present. When it
  // is not, there is nothing to wait for — derive `loading` false during render
  // instead of setState-in-effect (which cascaded a second render on every
  // mount and made the Sign in control flicker).
  const [sessionLoading, setSessionLoading] = useState(true);
  const [authCallbackError, setAuthCallbackError] = useState<string | null>(null);
  const [authBannedNotice, setAuthBannedNotice] = useState(false);
  const [authCallbackConfirmation, setAuthCallbackConfirmation] = useState<{
    label: string | null;
    confirm: () => void;
  } | null>(null);
  /** Confirmation receipt after an unowned callback is accepted. */
  const [authSignedInNotice, setAuthSignedInNotice] = useState<string | null>(null);
  const [socialProviderRead, setSocialProviders] =
    useState<SocialAuthProviderAvailability | null>(null);
  const socialProviders = socialProviderRead ?? NO_SOCIAL_AUTH_PROVIDERS;
  const [welcomeBack, setWelcomeBack] = useState<ResumeHint | null>(null);
  const [rejectedContributionAuth, setRejectedContributionAuth] =
    useState<AccountAuthSnapshot | null>(null);
  const rejectedContributionAuthRef =
    useRef<AccountAuthSnapshot | null>(null);
  const configured = isAuthConfigured();
  const loading = configured && sessionLoading;
  const supabaseProviderState = readProviderAuthState("supabase");
  const providerAuthState =
    configured && supabaseProviderState === "unresolved"
      ? "unresolved"
      : supabaseProviderState === "authenticated"
        ? "authenticated"
        : supabaseProviderState === "unavailable"
          ? "unavailable"
          : "signed-out";
  const sessionTransitions = useRef(createAuthSessionTransitionTracker());
  const sessionRecoveryVersion = useRef(0);
  const accountActionInFlight = useRef(0);
  const lostSessionRecovery = useRef<Promise<void> | null>(null);
  const lostSessionUserId = useRef<string | null>(null);
  const nativeAuthLifetime = useRef(createNativeAuthLifetime());
  const nativeAuthAttempt = useRef<string | null>(null);
  const publishAuthEvent = useRef<((event: string, session: Session | null) => void) | null>(null);
  const updateSession = useCallback(
    (nextSession: Session | null, event: string | null = null, recovering = false) => {
      const previousUserId = sessionTransitions.current.currentUserId();
      const nextUserId = nextSession?.user.id ?? null;
      const signedIn = sessionTransitions.current.update(event, nextUserId);
      const nextProviderAuthState = recovering ? "unavailable" : resolveSupabaseAuthState(
        event === "INITIAL_SESSION" ? "initial-session" : "auth-event",
        nextSession !== null,
        sessionTransitions.current.currentUserId(),
      );
      if (nextProviderAuthState) {
        setProviderAuthState("supabase", nextProviderAuthState);
      }
      startPlanPushSession(nextUserId, nextUserId ? messageNotificationSessionFromToken(nextSession?.access_token ?? null, nextUserId) : null);
      setProviderIdentity("supabase", nextUserId);
      // THE BOUNDARY. Before any child re-renders on the new session, bind this
      // device's cached identity to the account that now owns it. A different
      // account - or a device carrying artifacts nobody stamped - loses the
      // whole set in one pass, so the previous person's handle can never be
      // read as this one's. Runs first because everything downstream (the
      // canonical read, the You tab, every composer) reads that storage.
      // Another tab may already have changed the shared owner stamp. This
      // tab's sessionStorage still belongs to its previous live account.
      const tabOwnerChanged = liveAccountDeparted(previousUserId, nextUserId);
      if (tabOwnerChanged) {
        const preservePlan = recovering && nextUserId === null && deviceAccountOwner(browserLocalStorage()) === previousUserId;
        try { browserLocalStorage()?.removeItem(PINT_DROP_SIGN_IN_HANDOFF_KEY); } catch {}
        clearDepartedTabSession(browserSessionStorage(), preservePlan);
        try { browserLocalStorage()?.removeItem(PLAN_HOST_NAME_KEY); } catch {}
        if (nextUserId === null && !preservePlan) {
          clearPersistedPlanDrafts({ planDraft: browserSessionStorage(), routeDraft: browserLocalStorage() });
          clearPlanIntakeDraft(browserLocalStorage());
        }
      }
      const deviceOwnerChanged = nextUserId
        ? bindDeviceAccountOwner(nextUserId, browserLocalStorage(), browserSessionStorage())
        : false;
      if (deviceOwnerChanged || tabOwnerChanged) emitDeviceIdentityChanged();
      if (previousUserId !== nextUserId) {
        // A new account is owed a fresh answer, and no answer is honest until
        // its own canonical read lands.
        setCanonicalIdentityState(nextUserId ? UNKNOWN_IDENTITY : NOBODY_IDENTITY);
      }
      const nextAuth = captureAccountAuth(nextUserId, nextSession);
      if (
        nextAuth &&
        rejectedContributionAuthRef.current &&
        !sameAccountAuth(nextAuth, rejectedContributionAuthRef.current)
      ) {
        rejectedContributionAuthRef.current = null;
        setRejectedContributionAuth(null);
      }
      installedSession.current = nextSession;
      setSession(nextSession);
      return signedIn;
    },
    [],
  );
  const invalidateContributionAuth = useCallback(
    (auth: AccountAuthSnapshot) => {
      const rejected = rejectAccountAuth(
        rejectedContributionAuthRef.current,
        auth,
      );
      rejectedContributionAuthRef.current = rejected;
      setRejectedContributionAuth(rejected);
    },
    [],
  );
  const getCurrentUserId = useCallback(
    () => sessionTransitions.current.currentUserId(),
    [],
  );

  useEffect(() => {
    setProviderAuthState("supabase", configured ? "unresolved" : "signed-out");
  }, [configured]);
  useOwnerPlanHold(providerAuthState);
  useUnconfirmedSignOut(useCallback(() => {
    if (accountActionInFlight.current === 0) updateSession(null, "SIGNED_OUT");
  }, [updateSession]));
  useEffect(() => session && nativePlatform()
    ? startNativePushSession(session.user.id, planPushEnabled(session.user.id))
    : undefined, [session]);
  // React Strict Mode replays effects in development. Reuse one completion so
  // the callback tokens are never applied twice by the replayed mount effect.
  const callbackSessionInFlight = useRef<
    Promise<PreparedAuthCallbackSession<Session>> | null
  >(null);

  const sessionBootstrapInFlight = useRef<ReturnType<typeof bootstrapAuthSession> | null>(null);
  // True while the boot is bringing back a session the person already had
  // (the durable cookie resumes one through `auth.setSession`, which announces
  // `SIGNED_IN`). That is a restore, never an arrival.
  const sessionRestoreInFlight = useRef(false);

  useEffect(() => {
    if (!configured) return;
    let active = true;
    void loadSocialAuthProviders().then((availability) => {
      if (active) {
        setSocialProviders(availability ?? NO_SOCIAL_AUTH_PROVIDERS);
      }
    });
    return () => {
      active = false;
    };
  }, [configured]);
  const capturedCallback = useRef<Promise<CapturedAuthCallback | null> | undefined>(undefined);

  useEffect(() => {
    const user = session?.user ?? null;
    let active = true;
    let settled = false;
    const requestRevision = identityReadRevision.current;
    let timeout: number | undefined;
    const ownsAccount = () => active && !providerAccountSignal.aborted &&
      getCurrentUserId() === (user?.id ?? null);
    const current = () => ownsAccount() && !settled &&
      requestRevision === identityReadRevision.current;
    const finish = () => {
      settled = true;
      window.clearTimeout(timeout);
    };
    // Offer Retry and free other readers after eight seconds. The original answer can still
    // arrive until a retry, handle or session change. Until then a resolved one is this account's.
    let offeredRetry = false;
    const unavailable = () => {
      if (!current() || offeredRetry) return;
      offeredRetry = true;
      forgetCurrentIdentityRead();
      setCanonicalIdentityState((known) => known.status === "resolved" ? known : { status: "unavailable" });
    };
    const onChanged = (event: Event) => {
      if (!ownsAccount()) return;
      const handle = identityHandleForOwner(
        (event as CustomEvent<unknown>).detail,
        user?.id ?? null,
      );
      if (handle !== null && user) {
        finish();
        setCanonicalIdentityState({
          status: "resolved",
          identity: { ownerId: user.id, handle: normalizeHandle(handle) },
        });
        rememberAccountHandle(user.id, normalizeHandle(handle));
      }
    };
    window.addEventListener(IDENTITY_HANDLE_CHANGED_EVENT, onChanged);
    async function loadCanonicalHandle() {
      if (!user) {
        if (current()) setCanonicalIdentityState(NOBODY_IDENTITY);
        return;
      }
      timeout = window.setTimeout(unavailable, 8_000);
      const resolution = await import("@/lib/identityClient").then(({ resolveCanonicalIdentity }) =>
        current() ? resolveCanonicalIdentity(user.id, session, browserLocalStorage(), undefined, current) : null,
      ).catch(() => null);
      if (!current()) return;
      if (!resolution?.ok) {
        unavailable();
        finish();
        return;
      }
      finish();
      setCanonicalIdentityState({
        status: "resolved",
        identity: resolution.identity,
      });
      rememberAccountHandle(
        user.id,
        identityHandleForOwner(resolution.identity, user.id),
      );
    }
    void loadCanonicalHandle();
    return () => {
      active = false;
      finish();
      window.removeEventListener(IDENTITY_HANDLE_CHANGED_EVENT, onChanged);
    };
  }, [session, identityReadAttempt, getCurrentUserId, providerAccountSignal]);

  useEffect(() => {
    // Capture callback inputs once across React Strict Mode's effect replay and
    // scrub the address bar synchronously, before any exchange/network await.
    if (capturedCallback.current === undefined) {
      capturedCallback.current = scrubAuthCallback(
        window.location.href,
        (cleanUrl) => window.history.replaceState(window.history.state, "", cleanUrl),
        {
          persistentStorage: browserLocalStorage(),
          tabStorage: browserSessionStorage(),
          lockManager: browserLockManager(),
          onFragmentRestored: () => {
            window.dispatchEvent(new Event(AUTH_RETURN_FRAGMENT_RESTORED_EVENT));
          },
        },
      );
    }
    const callbackCapture = capturedCallback.current ?? Promise.resolve(null);

    // No Supabase public env: `loading` is already derived false during render
    // (`configured && sessionLoading`). Still scrub a leftover callback URL so
    // a reader who landed with one is not stranded. setAuthCallbackError is
    // gated on still-mounted so unmount does not setState after teardown.
    // Even with no exchange to run (unconfigured, missing client), the sweep
    // still owes the address bar a clean URL: a scrub the browser refused or a
    // router write reverted must not leave one-time credentials on show.
    const lingeringSweepTimeout = window.setTimeout(
      scrubLingeringBrowserAuthCallback,
      2_000,
    );

    const reportCallbackFailure = (callbackAttempt: AuthCallbackAttempt | null) => {
      if (callbackAttempt) setAuthCallbackError(AUTH_CALLBACK_ERROR_MESSAGE);
    };

    if (!configured) {
      let active = true;
      void callbackCapture.then((captured) => {
        const callbackAttempt = captured?.attempt ?? null;
        if (callbackAttempt?.attemptId) {
          releaseBrowserAuthAttempt(callbackAttempt.attemptId);
        }
        captured?.releaseCoordination();
        scrubLingeringBrowserAuthCallback();
        if (!active) return;
        reportCallbackFailure(callbackAttempt);
      });
      return () => {
        active = false;
        window.clearTimeout(lingeringSweepTimeout);
      };
    }

    let active = true;
    let subscription: { unsubscribe: () => void } | null = null;
    let clientLoadInFlight = true;
    let confirmingCallback = false;
    let bootstrapRetryPending = false;
    let retrySessionBootstrap: (() => void) | null = null;
    // Session restoration is additive; it must never hold the anonymous app or
    // Pub Pal onboarding behind an infinite loading screen when the provider is
    // slow, blocked, or temporarily unavailable. This fail-soft boundary also
    // covers the lazy supabase-js chunk import; sessionLoading stays true until
    // the client resolves and a session (or its absence) is known, so the
    // signed-in header never flickers signed-out → signed-in. A later auth
    // event can still hydrate the session after this boundary. All setState
    // calls below run from async callbacks or event handlers — never the
    // effect body — so react-hooks/set-state-in-effect stays clean.
    let loadingTimeout: number | undefined;
    const armLoadingTimeout = () => {
      loadingTimeout = window.setTimeout(() => {
        if (!active) return;
        const timeoutAuthState = resolveSupabaseAuthState(
          "timeout",
          sessionTransitions.current.currentUserId() !== null,
          sessionTransitions.current.currentUserId(),
        );
        if (timeoutAuthState) setProviderAuthState("supabase", timeoutAuthState);
        setSessionLoading(false);
      }, AUTH_SESSION_BOOTSTRAP_TIMEOUT_MS);
    };

    // Only auth intent or session evidence loads the SDK. The bootstrap
    // ceiling starts after release, and the hint is shared with restoration.
    let resumeHint: ReturnType<typeof fetchResumeHint> | null = null;
    const readResumeHint = () => (resumeHint ??= fetchResumeHint());
    markPubmaxTiming("pubmax:auth-provider-mounted");
    const clientTurn = authClientTurn(window, {
      storedSession: hasStoredBrowserSession(browserLocalStorage()),
      storedSessionNow: () => hasStoredBrowserSession(browserLocalStorage()),
      pendingSignIn: hasPendingAuthAttempt(browserLocalStorage()),
      callback: callbackCapture.then((captured) => Boolean(captured?.attempt)),
      durableSession: () => readResumeHint().then((hint) => hint.status === "present"),
      clientBuilt: ensureSupabaseBrowserForSession,
    });
    pendingClientTurn.current = clientTurn;
    // A negative hint can answer an anonymous page without loading the SDK.
    let clientWaiting = clientTurn.waiting;
    void clientTurn.ready.then(() => { clientWaiting = false; });
    const resumeSessionLoading = () => {
      if (!active || sessionTransitions.current.currentUserId() !== null || readProviderAuthState("supabase") === "authenticated") return;
      setProviderAuthState("supabase", "unresolved");
      setSessionLoading(true);
    };
    let bootstrapMarked = false;
    const markBootstrapSettled = () => {
      if (bootstrapMarked) return;
      bootstrapMarked = true;
      markPubmaxTiming("pubmax:auth-bootstrap-settled");
    };
    let deferredCheckInFlight = false;
    const checkDeferredSession = (retry = false, retainReconnect = false) => {
      if (!clientWaiting) return;
      if (deferredCheckInFlight) {
        if (retainReconnect) bootstrapRetryPending = true;
        return;
      }
      bootstrapRetryPending = false;
      if (retry && readProviderAuthState("supabase") !== "unavailable") return;
      if (retry) resumeHint = null;
      deferredCheckInFlight = true;
      void Promise.all([callbackCapture, readResumeHint()]).then(([captured, hint]) => {
        if (!active || !clientWaiting) return;
        if (captured?.attempt || hint.status === "present") {
          resumeSessionLoading();
          clientTurn.releaseForSignIn();
          return;
        }
        const state = readProviderAuthState("supabase");
        if (state === "authenticated" || state === "signed-out") return;
        setProviderAuthState("supabase", hint.status === "absent" ? "signed-out" : "unavailable");
        setSessionLoading(false);
      }, () => {}).finally(() => {
        deferredCheckInFlight = false;
        if (bootstrapRetryPending) retryBootstrap();
      });
    };
    checkDeferredSession();

    // Lazy-load the browser client (dynamic import) off the critical path, then
    // subscribe and restore. Everything client-dependent runs after it resolves.
    //
    // The load can REJECT (a deploy moved the chunk, the connection dropped
    // mid-download). That is a read we could not run, not an answer about the
    // viewer, so it is retried and then published as unavailable - never as a
    // confident sign-out. An unhandled rejection here used to leave the 20
    // second ceiling to settle it, and every page in the tab then painted its
    // signed-out variant over an intact session (lib/authClientLoad.ts).
    const loadClient = () => clientTurn.ready.then(() => {
      if (!active) return null;
      if (clientTurn.waiting && hasStoredBrowserSession(browserLocalStorage())) resumeSessionLoading();
      armLoadingTimeout();
      return loadAuthClientWithRetry(ensureSupabaseBrowser, {
        delay: (ms) =>
          new Promise<void>((resolve) => {
            window.setTimeout(resolve, ms);
          }),
      });
    }).then((outcome) => {
      if (!active || !outcome) return;

      if (outcome.status === "unavailable") {
        // Say nothing about the viewer and stop the ceiling from saying it for
        // us. A stale document is the likeliest cause, so ask the deployment
        // skew check to run: it reloads onto the current deployment, and its
        // own guards refuse a loop or a page with unsaved input.
        window.clearTimeout(loadingTimeout);
        setProviderAuthState("supabase", "unavailable");
        setSessionLoading(false);
        void callbackCapture
          .then((captured) => {
            const callbackAttempt = captured?.attempt ?? null;
            if (callbackAttempt?.attemptId) {
              releaseBrowserAuthAttempt(callbackAttempt.attemptId);
            }
            captured?.releaseCoordination();
            scrubLingeringBrowserAuthCallback();
            if (!active) return;
            reportCallbackFailure(callbackAttempt);
          })
          .finally(() => {
            requestDeploymentSkewCheck();
          });
        return;
      }

      const supabase = outcome.status === "ready" ? outcome.client : null;

      // Unconfigured / SSR-only: nothing to subscribe to.
      if (!supabase) {
        window.clearTimeout(loadingTimeout);
        const unavailableAuthState = resolveSupabaseAuthState(
          "bootstrap",
          false,
          sessionTransitions.current.currentUserId(),
        );
        if (unavailableAuthState) {
          setProviderAuthState("supabase", unavailableAuthState);
        }
        setSessionLoading(false);
        void callbackCapture.then((captured) => {
          const callbackAttempt = captured?.attempt ?? null;
          if (callbackAttempt?.attemptId) {
            releaseBrowserAuthAttempt(callbackAttempt.attemptId);
          }
          captured?.releaseCoordination();
          scrubLingeringBrowserAuthCallback();
          if (!active) return;
          reportCallbackFailure(callbackAttempt);
        });
        return;
      }

      const recoverLostSession = (userId: string) => {
        const version = ++sessionRecoveryVersion.current;
        lostSessionUserId.current = userId;
        const current = () => active && version === sessionRecoveryVersion.current &&
          accountActionInFlight.current === 0 && sessionTransitions.current.currentUserId() === null;
        // A failed account switch bumps the version without installing a session.
        retrySessionBootstrap = () => {
          if (active && accountActionInFlight.current === 0 && lostSessionUserId.current === userId &&
              sessionTransitions.current.currentUserId() === null) recoverLostSession(userId);
        };
        sessionRestoreInFlight.current = true;
        // Supabase holds its auth lock while notifying subscribers.
        const recovery: Promise<void> = Promise.resolve().then(async () => {
          const baseline = captureRecoverySessionBaseline();
          if (!current()) return;
          const result = await redeemPersistedSession();
          if (!current()) return;
          if (result.status === "restored") {
            await installResumedSession(result.session, userId, current, baseline);
          } else if (result.status === "banned" || (result.status !== "unavailable" && !hasStoredBrowserSession(browserLocalStorage()))) {
            updateSession(null, "SIGNED_OUT");
            if (result.status === "banned") setAuthBannedNotice(true);
            if (result.status === "expired") setWelcomeBack({ maskedEmail: result.maskedEmail });
          }
        }).finally(() => {
          if (lostSessionRecovery.current === recovery) {
            sessionRestoreInFlight.current = false;
            lostSessionRecovery.current = null;
            if (bootstrapRetryPending) retryBootstrap();
          }
        });
        lostSessionRecovery.current = recovery;
      };
      let returningAttempt: string | null = null;
      const sessionChanging = () => clientLoadInFlight || confirmingCallback || accountActionInFlight.current > 0 || !!sessionBootstrapInFlight.current ||
        sessionRestoreInFlight.current || !!lostSessionRecovery.current || lostSessionUserId.current !== null || sessionInstallationInFlight();
      // A hidden tab hears its own repeat when it comes to the front, and asks then: another device may have set a password or a handle.
      const readRepeat = (event: string, next: Session | null) => {
        const repeated = !sessionChanging() && repeatsInstalledSession(event, next, installedSession.current);
        const unseen = repeated && document.visibilityState === "hidden";
        return { repeated, unseen, heldSession: unseen ? installedSession.current : next };
      };
      const handleAuthEvent = guestPlanCheckedFirst((event: string, nextSession: Session | null) => {
        if (!active || nativeSessionInstallationPending(nextSession) || ignoreStaleRecoverySessionEvent(nextSession)) return;
        if (nextSession && accountActionInFlight.current > 0 && sessionBootstrapInFlight.current) return;
        const previousUserId = sessionTransitions.current.currentUserId();
        const { repeated, unseen, heldSession } = readRepeat(event, nextSession);
        // Nobody here asked for this SIGNED_OUT, so the cookie decides whether the session has ended.
        const undecided = event === "SIGNED_OUT" && !nextSession && accountActionInFlight.current === 0 && (!!previousUserId || readProviderAuthState("supabase") !== "signed-out");
        if (nextSession) {
          sessionRecoveryVersion.current += 1;
          lostSessionUserId.current = null;
        }
        if (mayChangeIdentity(event) && !unseen) forgetCurrentIdentityRead();
        // Read both before updateSession binds this tab. Every open tab hears a sign-in, but only the tab that made it counts it.
        const priorOwner = event === "SIGNED_IN" ? deviceAccountOwner(browserLocalStorage()) : null;
        const madeHere = tabMadeSignIn(browserSessionStorage(), nextSession?.user.id ?? "");
        const signedIn = updateSession(heldSession ?? null, event, undecided);
        if (undecided) {
          if (previousUserId) recoverLostSession(previousUserId);
          else if (!sessionRestoreInFlight.current && !hasStoredBrowserSession(browserLocalStorage())) retryBootstrap();
          return;
        }
        // INITIAL_SESSION with no local session is only the beginning of a
        // cold boot. The durable cookie still needs to be checked before the
        // app can honestly publish a signed-out state.
        if (event !== "INITIAL_SESSION" || nextSession) {
          setSessionLoading(false);
        }
        if (nextSession) {
          setWelcomeBack(null);
          // The device's remembered-account lane mirrors the SAME refresh token
          // the durable cookie mirrors, for every account rather than only the
          // active one, so the switcher has something to switch back to. Same
          // trigger, same evictable storage, no access token
          // (lib/deviceAccountSessions.ts). Every event carrying a session
          // qualifies, because a rotation the lane missed is a dead door.
          rememberDeviceAccount(
            browserLocalStorage(),
            {
              userId: nextSession.user.id,
              refreshToken: nextSession.refresh_token,
              email: nextSession.user.email ?? null,
            },
            Date.now(),
          );
          emitDeviceAccountSessionsChanged();
          // Keep the durable resume cookie current: every sign-in, restore and
          // background token rotation re-extends its window and stores
          // the newest refresh token (lib/authSessionResume.ts). A switch lands
          // here too, which is the whole of how the cookie follows the ACTIVE
          // account: `setSession` fires SIGNED_IN, this re-persists, and
          // `inheritedResumeEmail` refuses to carry the previous account's
          // address across because the account id differs.
          if (
            event === "SIGNED_IN" ||
            event === "TOKEN_REFRESHED" ||
            event === "INITIAL_SESSION"
          ) {
            const version = sessionRecoveryVersion.current;
            const persist = () => {
              if (active && version === sessionRecoveryVersion.current) {
                void browserResumePersistence.persist(nextSession, browserLocalStorage(), event === "INITIAL_SESSION" || repeated);
              }
            };
            if (lostSessionRecovery.current) void lostSessionRecovery.current.then(persist);
            else persist();
          }
        }
        if (event === "SIGNED_IN" && nextSession?.user) {
          if (signedIn && !sessionRestoreInFlight.current) {
            if (isUserSignUp(nextSession.user, Date.now(), priorOwner, returningAttempt)) trackEvent("user_signed_up");
            if (madeHere) trackEvent("user_signed_in");
            // Only a GENUINE sign-in earns a greeting. A page load with a live
            // session never reaches here, so the map does not re-announce you.
            // The email-link callback lands here too: establishAuthCallbackSession
            // calls setSession, which fires SIGNED_IN through this subscription.
            markArrival(
              browserSessionStorage(),
              takeChosenIntent(browserLocalStorage(), Date.now()),
              Date.now(),
            );
          }
        }
        if (event === "SIGNED_OUT") {
          trackEvent("user_signed_out");
        }
      });
      publishAuthEvent.current = handleAuthEvent;
      const registration = supabase.auth.onAuthStateChange(handleAuthEvent);
      subscription = registration.data.subscription;
      // Unmounted while the chunk was loading: tear the subscription right back
      // down so the cleanup's null slot doesn't leak it.
      if (!active) {
        subscription.unsubscribe();
        return;
      }

      // Prime from callback tokens or any persisted session. Completion is
      // explicit so expired-link, missing-token, and network failures become
      // visible and one-time URL state is removed on both success and failure.
      const finishCallbackExchange = (
        exchange: AuthCallbackSessionResult<Session>,
        captured: CapturedAuthCallback,
        priceDraft?: string,
      ) => {
        if (!active) return;
        const callbackAttempt = captured.attempt;
        if (exchange.banned) {
          setAuthBannedNotice(true);
          setAuthCallbackError(null);
          void supabase.auth.signOut({ scope: "local" });
        } else if (exchange.failed) setAuthCallbackError(AUTH_CALLBACK_ERROR_MESSAGE);

        const exchangedSession = exchange.session;
        if (exchangedSession) {
          keepAppleSignInToken(browserLocalStorage(), {
            provider: webSignInProvider(browserLocalStorage(), captured),
            userId: exchangedSession.user.id,
            refreshToken: callbackAttempt.tokens?.providerRefreshToken,
          });
          window.clearTimeout(loadingTimeout);
          updateSession(exchangedSession);
          if (captured.localAttemptOwned && !exchange.failed && !exchange.banned) {
            claimHeldPrices(priceDraft, exchangedSession.user.id);
          }
          if (!exchange.failed && !exchange.banned) confirmPubVisit(browserLocalStorage(), captured.cleanUrl, exchangedSession.user.id, captured);
          const accountSignal = readProviderAccountSignal();
          const current = () => active && !accountSignal.aborted &&
            sessionTransitions.current.currentUserId() === exchangedSession.user.id;
          setSessionLoading(false);
          if (!captured.localAttemptOwned) {
            setAuthSignedInNotice(
              signedInAsMessage(exchangedSession.user),
            );
          }
          // The PKCE flow this app ran before left one-time code-verifier keys
          // behind; the implicit flow never clears them, so sweep them here.
          clearLegacyPkceVerifiers(browserLocalStorage());
          const referralClaimed = claimSignupReferralFromAuthCallback({
            currentUrl: window.location.href,
            callback: callbackAttempt,
            current,
            request: (input, init) =>
              authedActionFetch(input, init ?? {}, { requiresIdentity: true }),
            replaceUrl: (cleanUrl) => {
              window.history.replaceState(window.history.state, "", cleanUrl);
            },
          });
          // Account first, handle second: once the referral claim settles (a
          // navigation would abort its in-flight request), an account with no
          // claimed handle lands on the claim surface.
          void referralClaimed
            .catch(() => {})
            .then(async () => {
              if (!current()) return null;
              const { handleClaimRouteAfterSignIn } = await import("@/lib/identityClient");
              return current() ? handleClaimRouteAfterSignIn(
                exchangedSession, captured.cleanUrl, browserLocalStorage(), undefined, current,
              ) : null;
            }).catch(() => null)
            .then((destination) => {
              if (destination && current()) window.location.assign(destination);
            })
            .catch(() => {});
        }
      };

      const publishBootstrappedSession = (bootstrapped: Awaited<ReturnType<typeof bootstrapAuthSession>>, readVersion: number, checked = false): void => {
        if (bootstrapped.status === "local" && !checked) return afterGuestPlanCheck(bootstrapped.session.user.id, () => { if (active) publishBootstrappedSession(bootstrapped, readVersion, true); });
        window.clearTimeout(loadingTimeout);
        if (readVersion !== sessionRecoveryVersion.current || accountActionInFlight.current > 0) {
          markBootstrapSettled();
          return;
        }
        if (bootstrapped.status === "unavailable") {
          if (readProviderAuthState("supabase") === "unresolved") {
            setProviderAuthState("supabase", "unavailable");
          }
        } else if (bootstrapped.status === "local") {
          updateSession(bootstrapped.session);
        } else if (bootstrapped.status === "banned") {
          setAuthBannedNotice(true);
        } else if (bootstrapped.status === "expired") {
          setWelcomeBack({ maskedEmail: bootstrapped.maskedEmail });
        }
        if (bootstrapped.status !== "unavailable") {
          const bootstrapAuthState = resolveSupabaseAuthState(
            "bootstrap",
            sessionTransitions.current.currentUserId() !== null,
            sessionTransitions.current.currentUserId(),
          );
          if (bootstrapAuthState) {
            setProviderAuthState("supabase", bootstrapAuthState);
          }
        }
        // A restored result has already awaited auth.setSession. Supabase emits
        // SIGNED_IN through the subscription above, so the session and identity
        // boundary are updated before this loading state is cleared.
        setSessionLoading(false);
        markBootstrapSettled();
      };

      return (async () => {
        await Promise.resolve();
        const captured = await callbackCapture;
        if (!active) return;
        const callbackAttempt = captured?.attempt ?? null;
        let exchange: AuthCallbackSessionResult<Session> | null = null;
        let priceDraft: string | undefined;
        let verificationFailed = false;
        let unownedAccountBanned = false;
        let confirmation: Extract<PreparedAuthCallbackSession<Session>, { status: "confirmation-required" }> | null = null;
        try {
          if (captured && callbackAttempt?.tokens && !callbackAttempt.providerError) {
            returningAttempt = callbackAttempt.attemptId;
            if (!callbackSessionInFlight.current) {
              callbackSessionInFlight.current = prepareAuthCallbackSession(
                supabase.auth,
                callbackAttempt.tokens,
                captured.localAttemptOwned,
                (refreshToken) =>
                  mintSessionFromRefreshToken(
                    refreshToken,
                    browserDeviceAccountSwitchDeps(),
                  ),
                (accessToken) => fetchAuthCallbackUser(accessToken, browserDeviceAccountSwitchDeps()),
                callbackAttempt.attemptId,
              );
            }
            const prepared = await callbackSessionInFlight.current;
            if (!active) return;
            if (prepared.status === "established") {
              exchange = prepared.result;
            } else if (prepared.status === "confirmation-required") {
              confirmation = prepared;
            } else if (prepared.status === "banned") {
              unownedAccountBanned = true;
            } else {
              verificationFailed = true;
            }
          }
        } finally {
          if (callbackAttempt?.attemptId) priceDraft = releaseBrowserAuthAttempt(callbackAttempt.attemptId);
          captured?.releaseCoordination();
        }
        // Scrub again even when confirmation is pending or verification failed.
        scrubLingeringBrowserAuthCallback();
        if (!active) return;
        if (exchange && captured) finishCallbackExchange(exchange, captured, priceDraft);
        if (unownedAccountBanned) {
          setAuthBannedNotice(true);
          setAuthCallbackError(null);
        } else if (
          verificationFailed ||
          (callbackAttempt && (callbackAttempt.providerError || !callbackAttempt.tokens))
        ) {
          setAuthCallbackError(AUTH_CALLBACK_ERROR_MESSAGE);
        }
        if (exchange?.session) return;

        const readVersion = sessionRecoveryVersion.current;
        sessionRestoreInFlight.current = true;
        const bootstrap = sessionBootstrapInFlight.current ??= bootstrapAuthSession(supabase.auth, {
          readHint: readResumeHint,
          current: () => readVersion === sessionRecoveryVersion.current && accountActionInFlight.current === 0,
        }).catch(() => ({ status: "unavailable" } as const));
        let bootstrapped: Awaited<ReturnType<typeof bootstrapAuthSession>>;
        try {
          bootstrapped = await bootstrap;
        } finally {
          if (sessionBootstrapInFlight.current === bootstrap) sessionBootstrapInFlight.current = null;
          sessionRestoreInFlight.current = false;
        }
        if (!active) return;
        publishBootstrappedSession(bootstrapped, readVersion);
        retrySessionBootstrap = () => {
          const retryVersion = sessionRecoveryVersion.current;
          sessionRestoreInFlight.current = true;
          const retry = bootstrapAuthSession(supabase.auth, {
            current: () => retryVersion === sessionRecoveryVersion.current && accountActionInFlight.current === 0,
          }).catch(() => ({ status: "unavailable" } as const));
          sessionBootstrapInFlight.current = retry;
          void retry.then((retried) => {
            if (sessionBootstrapInFlight.current === retry) sessionBootstrapInFlight.current = null;
            sessionRestoreInFlight.current = false;
            if (active) publishBootstrappedSession(retried, retryVersion);
            if (bootstrapRetryPending) retryBootstrap();
          });
        };
        if (confirmation && captured) {
          const prepared = confirmation;
          setAuthCallbackConfirmation({
            label: prepared.identity.label,
            confirm: () => {
              confirmingCallback = true;
              void prepared.confirm().then((confirmed) => {
                finishCallbackExchange(confirmed, captured);
              }).finally(() => { confirmingCallback = false; });
            },
          });
        }
      })();
    }).finally(() => {
      clientLoadInFlight = false;
      if (bootstrapRetryPending) retryBootstrap();
    });

    const retryBootstrap = (retainReconnect = false) => {
      if (!active || accountActionInFlight.current > 0) return;
      if (hasPendingAuthAttempt(browserLocalStorage())) clientTurn.releaseForSignIn();
      if (clientWaiting) {
        checkDeferredSession(true, retainReconnect);
        return;
      }
      if (clientLoadInFlight || sessionRestoreInFlight.current) {
        bootstrapRetryPending = true;
        return;
      }
      bootstrapRetryPending = false;
      if (readProviderAuthState("supabase") !== "unavailable") return;
      if (lostSessionRecovery.current) return;
      if (retrySessionBootstrap) retrySessionBootstrap();
      else {
        clientLoadInFlight = true;
        void loadClient();
      }
    };
    retrySessionRead.current = retryBootstrap;
    const stopBootstrapRetry = subscribeToReconnectRecovery(() => retryBootstrap(true));
    const retryOnFocus = () => retryBootstrap();
    window.addEventListener("focus", retryOnFocus);
    void loadClient();

    return () => {
      active = false;
      bootstrapRetryPending = false;
      retrySessionRead.current = null;
      pendingClientTurn.current = null;
      clientTurn.cancel();
      window.clearTimeout(loadingTimeout);
      window.clearTimeout(lingeringSweepTimeout);
      stopBootstrapRetry();
      window.removeEventListener("focus", retryOnFocus);
      subscription?.unsubscribe();
      publishAuthEvent.current = null;
    };
  }, [configured, updateSession]);

  useEffect(() => {
    if (pathname !== null) pendingClientTurn.current?.updatePathname(pathname);
  }, [pathname]);

  const cancelPendingNativeAuth = useCallback((preserveEmailReceipt = false) => {
    if (!preserveEmailReceipt && typeof window !== "undefined") {
      discardNativeEmailAttempt(browserLocalStorage(), browserSessionStorage(), window.location.origin);
    }
    const installation = nativeAuthLifetime.current.invalidate();
    discardCancelledNativeSessionInstallation();
    const attemptId = nativeAuthAttempt.current;
    nativeAuthAttempt.current = null;
    if (attemptId) {
      releaseBrowserAuthAttempt(attemptId);
      void cancelNativeAuthSession(attemptId);
    }
    return installation;
  }, []);

  useEffect(() => () => { void cancelPendingNativeAuth(true); }, [cancelPendingNativeAuth]);

  const cancelSignInAttempt = useCallback((options?: CancelAuthAttemptOptions) => {
    const keepEmailLink = options?.keepEmailLink === true;
    void cancelPendingNativeAuth(keepEmailLink);
    // A sent iPhone link finishes only while its receipt and its attempt claim
    // both survive, so a prompt closing without a cancel leaves both alone.
    const sentLink = keepEmailLink && typeof window !== "undefined"
      ? readNativeEmailReceipt(browserLocalStorage(), window.location.origin)?.id ?? null
      : null;
    cancelBrowserAuthAttempt(sentLink);
  }, [cancelPendingNativeAuth]);

  const finishNativeSignIn = useCallback((result: { session: Session; captured: CapturedAuthCallback }, current: () => boolean, draft?: string) => {
    if (!current() || !finishNativeSessionInstallation(result.session)) return;
    publishAuthEvent.current?.("SIGNED_IN", result.session);
    const accountSignal = readProviderAccountSignal();
    const ownsAccount = () => current() && !accountSignal.aborted &&
      sessionTransitions.current.currentUserId() === result.session.user.id;
    if (!ownsAccount()) return;
    if (result.captured.localAttemptOwned) claimHeldPrices(draft, result.session.user.id);
    setSessionLoading(false);
    setAuthCallbackError(null);
    let returnUrl = result.captured.cleanUrl;
    confirmPubVisit(browserLocalStorage(), returnUrl, result.session.user.id, result.captured);
    const referralClaimed = claimSignupReferralFromAuthCallback({
      currentUrl: new URL(returnUrl, window.location.origin).toString(),
      callback: result.captured.attempt,
      request: (input, init) => authedActionFetch(input, init ?? {}, { requiresIdentity: true }),
      current: ownsAccount,
      // The return URL is not this page, so only the push target is cleaned;
      // rewriting this entry would pair its router state with another URL.
      replaceUrl: (cleanUrl) => {
        returnUrl = safeAuthNext(cleanUrl, window.location.origin);
      },
    });
    void referralClaimed.catch(() => {}).then(async () => {
      if (!ownsAccount()) return null;
      const { handleClaimRouteAfterSignIn } = await import("@/lib/identityClient");
      return ownsAccount()
        ? handleClaimRouteAfterSignIn(result.session, returnUrl, browserLocalStorage(), undefined, ownsAccount)
        : null;
    }).catch(() => null).then((destination) => {
      if (ownsAccount()) {
        router.push<string>(safeAuthNext(destination ?? returnUrl, window.location.origin) as Route);
      }
    }).catch(() => {});
  }, [router]);

  // A tap only reserves its place. The provider check may still refuse it, and
  // a refused tap must not end a sent link or an email sign-in in progress.
  // A cancel or a newer start during the check ends the reservation.
  const claimNativeIOSOAuth = useCallback(() => {
    if (typeof window === "undefined" || nativePlatform() !== "ios") return null;
    return nativeAuthLifetime.current.reserve();
  }, []);

  const startNativeIOSOAuth = useCallback(async (
    provider: "google" | "apple" | "azure",
    reservation: NonNullable<ReturnType<typeof claimNativeIOSOAuth>>,
    next?: string,
  ): Promise<AuthStartResult | { useExistingOAuth: true }> => {
    if (!reservation.current()) return { error: null };
    // The provider passed its check, so this start now replaces older native work.
    const installation = cancelPendingNativeAuth();
    const ticket = nativeAuthLifetime.current.begin();
    await installation;
    if (!ticket.current()) return { error: null };
    const supabase = await ensureSupabaseBrowser().catch(() => null);
    if (!ticket.current()) return { error: null };
    if (!supabase) return { error: "Sign-in isn't working right now." };
    const activeSession = await supabase.auth.getSession().catch(() => null);
    if (!ticket.current()) return { error: null };
    if (!activeSession || activeSession.error) return { error: AUTH_STATE_UNCONFIRMED_MESSAGE };
    if (activeSession.data.session) {
      const page = new URL(window.location.href);
      const addAccount = (page.pathname === "/login" || page.pathname === "/signin") &&
        page.searchParams.getAll(LOGIN_ADD_ACCOUNT_PARAM).length === 1 &&
        parseAddAccount(page.searchParams.get(LOGIN_ADD_ACCOUNT_PARAM));
      if (addAccount && readProviderAuthState("supabase") === "authenticated" &&
          sessionTransitions.current.currentUserId() === activeSession.data.session.user.id) {
        // Keep the existing Add account flow until session replacement has its own safe native proof.
        return { useExistingOAuth: true };
      }
      return { error: "You are already signed in. Use Switch account to add or change an account." };
    }
    if (sessionTransitions.current.currentUserId() !== null || readProviderAuthState("supabase") !== "signed-out") {
      return { error: AUTH_STATE_UNCONFIRMED_MESSAGE };
    }
    const revision = readProviderIdentityRevision();
    if (!await nativeAuthSessionAvailable()) return { error: "Update the iPhone app to use Google, Apple or Microsoft sign-in." };
    if (!ticket.current()) return { error: null };
    const attempt = await prepareAuthCallback(window.location.href, next);
    if ("navigationStarted" in attempt) return { error: null, navigating: true };
    if (!attempt.ok) return { error: attempt.message };
    if (!ticket.current()) {
      releaseBrowserAuthAttempt(attempt.id);
      return { error: null };
    }
    nativeAuthAttempt.current = attempt.id;
    let completed: Awaited<ReturnType<typeof completeNativeIOSOAuth>> = null;
    let draft: string | undefined;
    try {
      completed = await completeNativeIOSOAuth(provider, attempt, {
        ownership: {
          persistentStorage: browserLocalStorage(),
          tabStorage: browserSessionStorage(),
          lockManager: browserLockManager(),
        },
        current: () => ticket.current() && readProviderIdentityRevision() === revision,
        install: (result) => ticket.install(() => installNativeSession(
          supabase.auth, result,
          () => ticket.current() && readProviderIdentityRevision() === revision, attempt.id,
        )),
      });
    } finally {
      draft = releaseBrowserAuthAttempt(attempt.id);
      if (nativeAuthAttempt.current === attempt.id) nativeAuthAttempt.current = null;
    }
    if (!ticket.current()) return { error: null };
    if (!completed) return { error: AUTH_PROVIDER_INCOMPLETE_MESSAGE };
    keepAppleSignInToken(browserLocalStorage(), {
      provider, userId: completed.session.user.id, refreshToken: completed.providerRefreshToken,
    });
    finishNativeSignIn(completed, ticket.current, draft);
    return { error: null };
  }, [cancelPendingNativeAuth, finishNativeSignIn]);

  const nativeEmailCallbacks = useRef(new Set<string>());
  // Links this document already answered, so a second copy stays quiet.
  const settledNativeEmailCallbacks = useRef(new Set<string>());
  useEffect(() => {
    if (nativePlatform() !== "ios") return;
    readNativeEmailReceipt(browserLocalStorage(), window.location.origin);
    let active = true;
    let stop = () => {};
    void activateNativeEmailLinks((raw) => {
      const callback = readNativeEmailCallback(raw, window.location.origin);
      const storage = browserLocalStorage();
      const receipt = readNativeEmailReceipt(storage, window.location.origin);
      if (!callback || nativeEmailCallbacks.current.has(callback.id) || settledNativeEmailCallbacks.current.has(callback.id)) return;
      if (receipt?.id !== callback.id) {
        // This app can no longer finish the link: it expired, a newer request
        // replaced it, or it was cancelled. Say so to a signed-out reader.
        settledNativeEmailCallbacks.current.add(callback.id);
        void waitForNativeEmailReadiness().then((signedOut) => {
          if (active && signedOut) setAuthCallbackError(AUTH_CALLBACK_ERROR_MESSAGE);
        });
        return;
      }
      nativeEmailCallbacks.current.add(callback.id);
      void (async () => {
        try {
          const ready = await waitForNativeEmailReadiness();
          if (!active || readNativeEmailReceipt(storage, window.location.origin)?.id !== callback.id) return;
          if (!ready) {
            removeNativeEmailReceipt(storage, callback.id);
            releaseBrowserAuthAttempt(callback.id);
            setAuthCallbackError(AUTH_CALLBACK_ERROR_MESSAGE);
            return;
          }
          const ticket = nativeAuthLifetime.current.begin();
          const revision = readProviderIdentityRevision();
          const supabase = await ensureSupabaseBrowser().catch(() => null);
          const config = nativeEmailAuthConfig();
          if (!active || !ticket.current()) return;
          if (!supabase || !config) {
            removeNativeEmailReceipt(storage, callback.id); releaseBrowserAuthAttempt(callback.id);
            setAuthCallbackError(AUTH_CALLBACK_ERROR_MESSAGE);
            return;
          }
          const outcome = await completeNativeEmailLink(raw, {
            storage, origin: window.location.origin, config,
            ownership: { persistentStorage: storage, tabStorage: browserSessionStorage(), lockManager: browserLockManager() },
            current: () => active && ticket.current() && readProviderIdentityRevision() === revision,
            install: (result) => ticket.install(() => installNativeSession(supabase.auth, result,
              () => active && ticket.current() && readProviderIdentityRevision() === revision, callback.id)),
          });
          if (!active || !ticket.current()) return;
          if (outcome.status === "established") finishNativeSignIn(outcome, ticket.current, outcome.priceDraft);
          else if (outcome.status === "failed") setAuthCallbackError(AUTH_CALLBACK_ERROR_MESSAGE);
        } finally {
          nativeEmailCallbacks.current.delete(callback.id);
          settledNativeEmailCallbacks.current.add(callback.id);
        }
      })();
    }).then((cleanup) => { if (!active) cleanup(); else stop = cleanup; });
    return () => { active = false; stop(); };
  }, [finishNativeSignIn]);

  const startNativeEmail = useCallback(async (email: string | null, next?: string): Promise<MagicLinkResult | { useExistingEmail: true }> => {
    const installation = cancelPendingNativeAuth();
    const ticket = nativeAuthLifetime.current.begin();
    await installation;
    if (!ticket.current()) return NATIVE_EMAIL_SUPERSEDED;
    const supabase = await ensureSupabaseBrowser().catch(() => null);
    // A superseded start is quiet. A current session read failure stays visible.
    if (!ticket.current()) return NATIVE_EMAIL_SUPERSEDED;
    const activeSession = await supabase?.auth.getSession().catch(() => null);
    if (!ticket.current()) return NATIVE_EMAIL_SUPERSEDED;
    if (!supabase) return { status: "error", message: "Sign-in isn't working right now." };
    if (!activeSession || activeSession.error) return { status: "error", message: AUTH_STATE_UNCONFIRMED_MESSAGE };
    if (activeSession.data.session) {
      const page = new URL(window.location.href);
      if ((page.pathname === "/login" || page.pathname === "/signin") && page.searchParams.getAll(LOGIN_ADD_ACCOUNT_PARAM).length === 1 &&
          parseAddAccount(page.searchParams.get(LOGIN_ADD_ACCOUNT_PARAM)) && readProviderAuthState("supabase") === "authenticated" &&
          sessionTransitions.current.currentUserId() === activeSession.data.session.user.id) return { useExistingEmail: true };
      return { status: "error", message: "You are already signed in. Use Switch account to add or change an account." };
    }
    if (sessionTransitions.current.currentUserId() !== null || readProviderAuthState("supabase") !== "signed-out") {
      return { status: "error", message: AUTH_STATE_UNCONFIRMED_MESSAGE };
    }
    const attempt = await prepareAuthCallback(window.location.href, next ?? defaultEmailAuthNext(window.location.href),
      () => ticket.current() && sessionTransitions.current.currentUserId() === null && readProviderAuthState("supabase") === "signed-out");
    if ("navigationStarted" in attempt) return { status: "error", message: "Continue sign-in on pubmaxxing.com." };
    if (!attempt.ok) return ticket.current() ? { status: "error", message: attempt.message } : NATIVE_EMAIL_SUPERSEDED;
    const config = nativeEmailAuthConfig();
    if (!config) { releaseBrowserAuthAttempt(attempt.id); return { status: "error", message: "Sign-in isn't working right now." }; }
    const prepared = await prepareNativeEmailReceipt(attempt, email, browserLocalStorage(), Date.now(), ticket.current, config);
    if (!ticket.current()) {
      removeNativeEmailReceipt(browserLocalStorage(), attempt.id); releaseBrowserAuthAttempt(attempt.id);
      return NATIVE_EMAIL_SUPERSEDED;
    }
    if (prepared.status !== "prepared") {
      removeNativeEmailReceipt(browserLocalStorage(), attempt.id); releaseBrowserAuthAttempt(attempt.id);
      return prepared.status === "storage"
        ? { status: "error", message: "Sign-in needs browser storage. Enable site storage, then try again." }
        : { status: "error", message: "Couldn't start sign-in. Try again." };
    }
    const result = email === null
      ? await requestResumeLink(prepared.receipt.callbackUrl, fetch, { codeChallenge: prepared.challenge })
      : await requestNativeEmailLink(email, prepared.receipt, prepared.challenge, config);
    if (result.status !== "sent") {
      removeNativeEmailReceipt(browserLocalStorage(), attempt.id); releaseBrowserAuthAttempt(attempt.id);
    }
    return ticket.current() ? result : NATIVE_EMAIL_SUPERSEDED;
  }, [cancelPendingNativeAuth]);

  // Android opens the provider through lib/nativeOAuth.ts and returns via its
  // HTTPS App Link. iPhone sign-in uses the separate authentication session above.
  // On the web supabase-js navigates before this handoff runs.
  const handOffToSystemBrowser = useCallback(
    async (systemBrowser: boolean, url: string | null | undefined, attemptId: string) => {
      // supabase-js has already started this page's redirect to the provider.
      if (!systemBrowser) return { error: null, navigating: true };
      if (!url) {
        releaseBrowserAuthAttempt(attemptId);
        return { error: "Couldn't start sign-in. Try again." };
      }
      const outcome = await openOAuthInSystemBrowser(url);
      if (outcome === "opened") return { error: null };
      // No system browser to hand to: take the web's own path.
      window.location.assign(url);
      return { error: null, navigating: true };
    },
    [],
  );

  const startSupabaseGoogleOAuth = useCallback(async (next: string | undefined, nativeClaim: ReturnType<typeof claimNativeIOSOAuth>): Promise<AuthStartResult> => {
    if (typeof window === "undefined") return { error: "Sign-in is unavailable on this page." };
    if (nativeClaim) {
      const native = await startNativeIOSOAuth("google", nativeClaim, next);
      if (!("useExistingOAuth" in native)) return native;
    }
    const attempt = await prepareAuthCallback(window.location.href, next);
    if ("navigationStarted" in attempt) return { error: null, navigating: true };
    if (!attempt.ok) return { error: attempt.message };
    const supabase = await ensureSupabaseBrowser().catch(() => null);
    if (!supabase) {
      releaseBrowserAuthAttempt(attempt.id);
      return { error: "Sign-in isn't working right now." };
    }
    // origin is only read inside this handler (post-mount, browser-only), so it
    // is SSR-safe. redirectTo must be an allowed URL in Supabase Auth settings.
    try {
      const systemBrowser = oauthOpensInSystemBrowser();
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: attempt.callbackUrl,
          ...(systemBrowser ? { skipBrowserRedirect: true } : {}),
        },
      });
      if (error) {
        releaseBrowserAuthAttempt(attempt.id);
        return { error: authAccountBanMessageFromError(error) ?? error.message };
      }
      return handOffToSystemBrowser(systemBrowser, data?.url, attempt.id);
    } catch {
      releaseBrowserAuthAttempt(attempt.id);
      return { error: "Couldn't start sign-in. Try again." };
    }
  }, [handOffToSystemBrowser, startNativeIOSOAuth]);

  const startSupabaseAppleOAuth = useCallback(async (next: string | undefined, nativeClaim: ReturnType<typeof claimNativeIOSOAuth>): Promise<AuthStartResult> => {
    if (typeof window === "undefined") return { error: "Sign-in is unavailable on this page." };
    if (nativeClaim) {
      const native = await startNativeIOSOAuth("apple", nativeClaim, next);
      if (!("useExistingOAuth" in native)) return native;
    }
    const attempt = await prepareAuthCallback(window.location.href, next);
    if ("navigationStarted" in attempt) return { error: null, navigating: true };
    if (!attempt.ok) return { error: attempt.message };
    const supabase = await ensureSupabaseBrowser().catch(() => null);
    if (!supabase) {
      releaseBrowserAuthAttempt(attempt.id);
      return { error: "Sign-in isn't working right now." };
    }
    markAppleSignInAttempt(browserLocalStorage(), attempt.id);
    try {
      const systemBrowser = oauthOpensInSystemBrowser();
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "apple",
        options: {
          redirectTo: attempt.callbackUrl,
          ...(systemBrowser ? { skipBrowserRedirect: true } : {}),
        },
      });
      if (error) {
        releaseBrowserAuthAttempt(attempt.id);
        return { error: authAccountBanMessageFromError(error) ?? error.message };
      }
      return handOffToSystemBrowser(systemBrowser, data?.url, attempt.id);
    } catch {
      releaseBrowserAuthAttempt(attempt.id);
      return { error: "Couldn't start sign-in. Try again." };
    }
  }, [handOffToSystemBrowser, startNativeIOSOAuth]);

  const startSupabaseMicrosoftOAuth = useCallback(async (next: string | undefined, nativeClaim: ReturnType<typeof claimNativeIOSOAuth>): Promise<AuthStartResult> => {
    if (typeof window === "undefined") return { error: "Sign-in is unavailable on this page." };
    if (nativeClaim) {
      const native = await startNativeIOSOAuth("azure", nativeClaim, next);
      if (!("useExistingOAuth" in native)) return native;
    }
    const attempt = await prepareAuthCallback(window.location.href, next);
    if ("navigationStarted" in attempt) return { error: null, navigating: true };
    if (!attempt.ok) return { error: attempt.message };
    const supabase = await ensureSupabaseBrowser().catch(() => null);
    if (!supabase) {
      releaseBrowserAuthAttempt(attempt.id);
      return { error: "Sign-in isn't working right now." };
    }
    try {
      const systemBrowser = oauthOpensInSystemBrowser();
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "azure",
        options: {
          redirectTo: attempt.callbackUrl,
          scopes: "email openid profile",
          ...(systemBrowser ? { skipBrowserRedirect: true } : {}),
        },
      });
      if (error) {
        releaseBrowserAuthAttempt(attempt.id);
        return { error: error.message };
      }
      return handOffToSystemBrowser(systemBrowser, data?.url, attempt.id);
    } catch {
      releaseBrowserAuthAttempt(attempt.id);
      return { error: "Couldn't start sign-in. Try again." };
    }
  }, [handOffToSystemBrowser, startNativeIOSOAuth]);

  const signInWithGoogle = useCallback(async (next?: string): Promise<AuthStartResult> => {
    const nativeClaim = claimNativeIOSOAuth();
    const guarded = await guardSocialAuthProvider(
      "google",
      () => startSupabaseGoogleOAuth(next, nativeClaim),
      () => loadSocialAuthProviders(globalThis.fetch, { fresh: true }),
    );
    setSocialProviders(guarded.availability ?? NO_SOCIAL_AUTH_PROVIDERS);
    return guarded.result;
  }, [claimNativeIOSOAuth, startSupabaseGoogleOAuth]);

  const signInWithApple = useCallback(async (next?: string): Promise<AuthStartResult> => {
    const nativeClaim = claimNativeIOSOAuth();
    const guarded = await guardSocialAuthProvider(
      "apple",
      () => startSupabaseAppleOAuth(next, nativeClaim),
      () => loadSocialAuthProviders(globalThis.fetch, { fresh: true }),
    );
    setSocialProviders(guarded.availability ?? NO_SOCIAL_AUTH_PROVIDERS);
    return guarded.result;
  }, [claimNativeIOSOAuth, startSupabaseAppleOAuth]);

  const signInWithMicrosoft = useCallback(async (next?: string): Promise<AuthStartResult> => {
    const nativeClaim = claimNativeIOSOAuth();
    const guarded = await guardSocialAuthProvider(
      "microsoft",
      () => startSupabaseMicrosoftOAuth(next, nativeClaim),
      () => loadSocialAuthProviders(globalThis.fetch, { fresh: true }),
    );
    setSocialProviders(guarded.availability ?? NO_SOCIAL_AUTH_PROVIDERS);
    return guarded.result;
  }, [claimNativeIOSOAuth, startSupabaseMicrosoftOAuth]);

  const signInWithEmail = useCallback(
    async (email: string, next?: string): Promise<MagicLinkResult> => {
      if (typeof window === "undefined") {
        return { status: "error", message: "Sign-in is unavailable on this page." };
      }
      if (nativePlatform() === "ios") {
        const native = await startNativeEmail(email, next);
        if (!("useExistingEmail" in native)) return native;
      }
      const attempt = await prepareAuthCallback(
        window.location.href,
        next ?? defaultEmailAuthNext(window.location.href), undefined, email,
      );
      if ("navigationStarted" in attempt) {
        return {
          status: "error",
          message: "Continue sign-in on pubmaxxing.com.",
        };
      }
      if (!attempt.ok) return { status: "error", message: attempt.message };
      const supabase = await ensureSupabaseBrowser().catch(() => null);
      if (!supabase) {
        releaseBrowserAuthAttempt(attempt.id);
        return { status: "error", message: "Sign-in isn't working right now." };
      }
      const result = await requestMagicLink(supabase.auth, email, attempt.callbackUrl);
      if (result.status !== "sent") {
        releaseBrowserAuthAttempt(attempt.id);
      }
      return result;
    },
    [startNativeEmail],
  );

  const activateRememberedAccount = useCallback(async (userId: string) => {
    const outcome = await activateDeviceAccount(userId, browserDeviceAccountSwitchDeps());
    emitDeviceAccountSessionsChanged();
    if (outcome.status === "needs_sign_in" && outcome.banned) setAuthBannedNotice(true);
    return outcome;
  }, []);

  const signOut = useCallback(
    async (scope: SignOutScope = "account"): Promise<void> => {
      sessionRecoveryVersion.current += 1;
      accountActionInFlight.current += 1;
      const endPlanPushDeparture = beginPlanPushDeparture();
      try {
        const stay = beginSignOut();
        const departing = sessionTransitions.current.currentUserId() ?? lostSessionUserId.current;
        lostSessionUserId.current = null;
        if (scope === "deleted-account") {
          if (departing) forgetDeletedAccountPlanPush(departing);
        } else await releasePlanPush().catch((error: unknown) => { stay(); throw error; });
        const marked = leaveBrowserSession();
        forgetDepartedAccounts(departing, scope === "device");
        await releaseMessagePush().catch(() => undefined);
        await stopLiveLocationBeforeAccountDeparture();
        releaseDeviceAccountOwner(browserLocalStorage(), browserSessionStorage());
        updateSession(null, "SIGNED_OUT");
        emitDeviceIdentityChanged();
        // A redeem response can still set a cookie after its install is cancelled.
        await lostSessionRecovery.current;
        await sessionBootstrapInFlight.current;
        await cancelPendingNativeAuth();
        const supabase = await ensureSupabaseBrowser();
        if (!supabase) return;
        // The provider can finish a refresh before SIGNED_OUT clears the session.
        // Clear device data after that final event, before another account takes over.
        // Local scope: signing out here ends this device's session, not the
        // account's sessions on its other devices.
        await supabase.auth.signOut({ scope: "local" });
        // Only an explicit sign-out removes the cookie. Recovery needs it after any other SIGNED_OUT.
        dropSessionAside();
        await browserResumePersistence.clear();
        await browserResumePersistence.clearCookie(marked);
        // The same set the account boundary clears, and the owner stamp with it.
        // Leaving the handle behind is what let the next account inherit it: the
        // session went and its name stayed.
        releaseDeviceAccountOwner(browserLocalStorage(), browserSessionStorage());
        emitDeviceIdentityChanged();
        // Again: a refresh during the clean-up can have put the account back.
        forgetDepartedAccounts(departing, scope === "device");
        emitDeviceAccountSessionsChanged();
        setWelcomeBack(null);
        if (scope === "device" || scope === "refused-session") return;
        // The person asked to leave ONE account on a device that still holds
        // another signed-in one. Leaving it signed out would strand a session
        // nothing on this page can reach, so the next remembered account takes
        // over through the one switch path. Its own arrival line names it, so
        // nobody is quietly renamed. A refusal simply leaves the device signed out.
        const next = nextSignedInDeviceAccount(
          readDeviceAccounts(browserLocalStorage()),
          departing,
        );
        if (!next) return;
        await activateRememberedAccount(next.userId);
      } finally {
        dropSessionAside();
        endPlanPushDeparture();
        accountActionInFlight.current -= 1;
      }
    },
    [activateRememberedAccount, cancelPendingNativeAuth, updateSession],
  );

  const switchAccount = useCallback(
    async (userId: string): Promise<DeviceAccountSwitchOutcome> => {
      sessionRecoveryVersion.current += 1;
      accountActionInFlight.current += 1;
      const endPlanPushDeparture = beginPlanPushDeparture();
      try {
        await lostSessionRecovery.current;
        await sessionBootstrapInFlight.current;
        await cancelPendingNativeAuth();
        if (userId === sessionTransitions.current.currentUserId()) {
          return { status: "switched", userId };
        }
        await releaseMessagePush().catch(() => undefined);
        let outcome: DeviceAccountSwitchOutcome;
        try {
          outcome = await activateRememberedAccount(userId);
        } finally {
          const current = sessionTransitions.current.currentUserId();
          if (current && current !== userId) void restoreMessagePushAccount(new AbortController().signal, current).catch(() => undefined);
        }
        if (outcome.status === "switched") trackEvent("account_switched");
        return outcome;
      } finally {
        endPlanPushDeparture();
        accountActionInFlight.current -= 1;
      }
    },
    [activateRememberedAccount, cancelPendingNativeAuth],
  );

  useEffect(() => {
    publishAuthActionState({
      status: !configured
        ? "signed-out"
        : loading
          ? "unknown"
          : session
            ? "signed-in"
            : supabaseProviderState === "unavailable"
              ? "unknown"
              : "signed-out",
      identityResolved:
        !configured || (canonicalIdentityState.status === "resolved" && !loading),
    });
  }, [canonicalIdentityState.status, configured, loading, session, supabaseProviderState]);

  const resumeSignIn = useCallback(async (next?: string): Promise<MagicLinkResult> => {
    if (typeof window === "undefined") {
      return { status: "error", message: "Sign-in is unavailable on this page." };
    }
    if (nativePlatform() === "ios") {
      const native = await startNativeEmail(null, next);
      if (!("useExistingEmail" in native)) return native;
    }
    const attempt = await prepareAuthCallback(
      window.location.href,
      next ?? defaultEmailAuthNext(window.location.href),
    );
    if ("navigationStarted" in attempt) {
      return { status: "error", message: "Continue sign-in on pubmaxxing.com." };
    }
    if (!attempt.ok) return { status: "error", message: attempt.message };
    const result = await requestResumeLink(attempt.callbackUrl);
    if (result.status !== "sent") {
      releaseBrowserAuthAttempt(attempt.id);
    }
    return result;
  }, [startNativeEmail]);

  const value = useMemo<AuthContextValue>(() => {
    const user = session?.user ?? null;
    const contributionAuth = accountComposerAuth(
      user?.id ?? null,
      session,
      rejectedContributionAuth,
    );
    const canonicalIdentity =
      canonicalIdentityState.status === "resolved"
        ? canonicalIdentityState.identity
        : null;
    const identityUnavailable = !loading && (user
      ? canonicalIdentityState.status === "unavailable"
      : providerAuthState === "unavailable");
    return {
      session,
      user,
      loading,
      configured,
      socialProviders,
      socialProvidersResolved: !configured || socialProviderRead !== null,
      signInWithGoogle,
      signInWithApple,
      signInWithMicrosoft,
      signInWithEmail,
      cancelAuthAttempt: cancelSignInAttempt,
      signOut,
      switchAccount,
      welcomeBack: user ? null : welcomeBack,
      resumeSignIn,
      handle: identityHandleForOwner(
        canonicalIdentity,
        user?.id ?? null,
      ),
      identityResolved:
        canonicalIdentityState.status === "resolved" && !loading && !identityUnavailable,
      identityUnavailable,
      retryIdentity,
      accountRevision,
      providerAuthState,
      supabaseAuthState: supabaseProviderState,
      rejectedContributionAuth,
      contributionAuth,
      invalidateContributionAuth,
      getCurrentUserId,
    };
  }, [
    session,
    loading,
    configured,
    socialProviders,
    socialProviderRead,
    signInWithGoogle,
    signInWithApple,
    signInWithMicrosoft,
    signInWithEmail,
    signOut,
    switchAccount,
    cancelSignInAttempt,
    welcomeBack,
    resumeSignIn,
    canonicalIdentityState,
    retryIdentity,
    accountRevision,
    providerAuthState,
    supabaseProviderState,
    rejectedContributionAuth,
    invalidateContributionAuth,
    getCurrentUserId,
  ]);
  const publishedValue = useDeferredFirstChange(value);

  return (
    <AuthContext.Provider value={publishedValue}>
      {session?.user && !session.user.is_anonymous ? <AccountActivity session={session} /> : null}
      {children}
      {authBannedNotice ? (
        session?.user ? null : <AuthAccountBannedNotice onDismiss={() => setAuthBannedNotice(false)} />
      ) : authCallbackConfirmation ? (
        <div className="authCallbackNotice authCallbackNotice--confirm" role="alert">
          <span>
            {authCallbackConfirmation.label
              ? `Sign in as ${authCallbackConfirmation.label}?`
              : "Sign in to this account?"}
          </span>
          <div className="authCallbackNoticeActions">
            <button
              type="button"
              onClick={() => {
                const pending = authCallbackConfirmation;
                setAuthCallbackConfirmation(null);
                pending.confirm();
              }}
            >
              Continue
            </button>
            <button type="button" onClick={() => setAuthCallbackConfirmation(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : authCallbackError ? (
        <div className="authCallbackNotice" role="alert">
          <span>{authCallbackError}</span>
          <button type="button" onClick={() => setAuthCallbackError(null)}>
            Dismiss
          </button>
        </div>
      ) : authSignedInNotice ? (
        <div className="authCallbackNotice authCallbackNotice--ok" role="status">
          <span>{authSignedInNotice}</span>
          <button type="button" onClick={() => setAuthSignedInNotice(null)}>
            Dismiss
          </button>
        </div>
      ) : null}
      {/* The warm second after a sign-in lands. Not a dialog and not a gate:
          it names the person and retires itself. Both it and the handle claim
          render nothing without a user, so neither is fetched without one. */}
      {session?.user ? <ArrivalWelcome /> : null}
      {session?.user ? (
        <AccountOnboarding
          authBannedNotice={authBannedNotice}
          onDismissAuthBannedNotice={() => setAuthBannedNotice(false)}
        />
      ) : null}
      {/* Signed-out account nudge after a high-intent action. Self-gates on
          auth + a pending trigger, so it renders nothing until armed. */}
      <IdentityNudge />
    </AuthContext.Provider>
  );
}
