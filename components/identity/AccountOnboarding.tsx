"use client";

import { formFieldValue } from "@/lib/formFieldValue";
import { usePathname, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import AccountDeviceControls from "@/components/auth/AccountDeviceControls";
import AuthAccountBannedNotice from "@/components/auth/AuthAccountBannedNotice";
import { useAuth, type SignOutScope } from "@/components/auth/AuthProvider";
import { useDeviceAccounts } from "@/components/auth/useDeviceAccounts";
import MapDoorLink from "@/components/nav/MapDoorLink";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { AUTH_ACCOUNT_BANNED_TERMS_PATH } from "@/lib/authAccountBan";
import {
  accountBoundFetch,
  captureAccountAuth,
  type AccountAuthSnapshot,
} from "@/lib/accountBoundFetch";
import { deferPasswordPrompt } from "@/lib/passwordPromptVisit";
import { trackEvent } from "@/lib/analytics";
import {
  checkAccountHandleAvailability,
  loadAccountOnboardingStatusWithRetry,
} from "@/lib/accountOnboardingClient";
import { parseFoundingMemberNumber } from "@/lib/foundingMembers";
import {
  emitIdentityHandleChanged,
  syncDeviceHandle,
} from "@/lib/identityClient";
import { normalizeHandle } from "@/lib/profileHandle";
import { assessPubmaxxHandle } from "@/lib/pubmaxxIdentity";
import { useReconnectRecovery } from "@/lib/useReconnectRecovery";
import { safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { accountClaimReturnToFromUrl, isCrewPagePath, safePintDropDoorReturnTo } from "@/lib/accountClaimReturnTo";
import { parseSocialShellSearch } from "@/lib/socialShell";
import { planActionDefersHandleClaim, subscribePlanAction } from "@/lib/planSignIn";
import { planPubReturn } from "@/lib/planAccountGate";
import { hasPendingPlanShortlistVoteClaimReturn } from "@/lib/planShortlistVoteReturn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { pendingPubVisit } from "@/lib/pubVisitReturn";
import { useFocusTrap } from "@/lib/useFocusTrap";
import NewAccountSteps from "./NewAccountSteps";

import "./accountOnboarding.css";

type Availability =
  | "idle"
  | "checking"
  | "available"
  | "taken"
  | "reserved"
  | "invalid";

type AccountOnboardingProps = {
  authBannedNotice?: boolean;
  onDismissAuthBannedNotice?: () => void;
};

type AccountOnboardingFormProps = {
  dialogRef?: RefObject<HTMLElement | null>;
  handle: string;
  availability: Availability;
  busy: boolean;
  error: string | null;
  accountActions?: ReactNode;
  onHandleChange: (value: string) => void;
  onSubmit: () => void;
};

export function canSubmitCheckedHandle(
  handle: string,
  checkedHandle: string | null,
  availability: Availability,
): boolean {
  return availability === "available" && handle === checkedHandle;
}

function availabilityCopy(availability: Availability): string | null {
  if (availability === "checking") return "Checking availability…";
  if (availability === "available") return "Handle available.";
  if (availability === "taken") return "That handle is already taken.";
  if (availability === "reserved") return "That handle isn't available.";
  if (availability === "invalid") {
    return "Use 3–30 letters, numbers, or underscores.";
  }
  return null;
}

function presentedHandle(value: string) {
  return value.trim().replace(/^@/, "").toLowerCase();
}

export function AccountOnboardingForm({
  dialogRef,
  handle,
  availability,
  busy,
  error,
  accountActions,
  onHandleChange,
  onSubmit,
}: AccountOnboardingFormProps): React.JSX.Element {
  const status = availabilityCopy(availability);
  const adoptHandle = (form: HTMLFormElement) => {
    const value = presentedHandle(formFieldValue(form, "username"));
    if (value === handle) return true;
    onHandleChange(value);
    return false;
  };
  const canSubmit =
    availability === "available" && handle.trim().length > 0 && !busy;
  return (
    <div className="accountOnboardingBackdrop" role="presentation">
      <section
        ref={dialogRef}
        className="accountOnboarding"
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="account-onboarding-title"
        aria-describedby="account-onboarding-lead account-onboarding-privacy"
      >
        <header className="accountOnboardingHead">
          <h2 id="account-onboarding-title">Choose your handle</h2>
          <p id="account-onboarding-lead">
            It&rsquo;s public and shows on everything you post.
          </p>
        </header>

        <form
          className="accountOnboardingForm"
          onPointerDownCapture={(event) => adoptHandle(event.currentTarget)}
          onKeyDownCapture={(event) => { if (event.key === "Enter") adoptHandle(event.currentTarget); }}
          onSubmit={(event) => {
            event.preventDefault();
            if (adoptHandle(event.currentTarget) && canSubmit) onSubmit();
          }}
        >
          <div className="accountOnboardingStep">
            <label className="accountOnboardingField accountOnboardingHandle">
              <span>Your handle</span>
              <span className="accountOnboardingInputWrap">
                <i aria-hidden="true">@</i>
                <input
                  defaultValue={handle}
                  onFocus={(event) => adoptHandle(event.currentTarget.form!)}
                  onBlur={(event) => adoptHandle(event.currentTarget.form!)}
                  onChange={(event) => {
                    const input = event.currentTarget;
                    const presented = presentedHandle(input.value);
                    if (presented !== input.value) input.value = presented;
                    onHandleChange(input.value);
                  }}
                  autoComplete="username"
                  enterKeyHint="done"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={31}
                  aria-describedby="account-onboarding-handle-status"
                />
              </span>
            </label>
            <p
              id="account-onboarding-handle-status"
              className={`accountOnboardingStatus is-${availability}`}
              role={availability === "taken" || availability === "reserved" ? "alert" : "status"}
            >
              {status ?? "3 to 30 letters, numbers or underscores."}
            </p>
          </div>

          <p id="account-onboarding-privacy" className="accountOnboardingPrivacy">
            You can add private details in your profile later.
          </p>
          {error && error !== status ? (
            <p className="accountOnboardingError" role="alert">
              {error}
            </p>
          ) : null}
          <div className="accountOnboardingActions">
            <button
              type="submit"
              className="accountOnboardingPrimary"
              disabled={!canSubmit}
            >
              {busy ? "Saving…" : availability === "checking" ? "Checking…" : "Save handle"}
            </button>
            <MapDoorLink className="accountOnboardingExplore">Open the map</MapDoorLink>
            {accountActions}
          </div>
        </form>
      </section>
    </div>
  );
}

export function AccountOnboardingLoadError({
  error,
  onRetry,
  offline = false,
}: {
  error: string;
  onRetry: () => void;
  offline?: boolean;
}): React.JSX.Element {
  return (
    <section
      className="accountOnboardingLoadError"
      aria-labelledby="account-onboarding-error-title"
    >
      <header className="accountOnboardingHead">
        <h2 id="account-onboarding-error-title">Can&rsquo;t finish setting up</h2>
        <p className="accountOnboardingError" role="alert">
          {offline ? "You're offline. We'll try again when you're back." : error}
        </p>
      </header>
      <button
        type="button"
        className="accountOnboardingPrimary accountOnboardingRetry"
        onClick={onRetry}
      >
        Try again
      </button>
    </section>
  );
}

function suggestedHandle(): string {
  try {
    const stored = window.localStorage.getItem("pubmax_handle") ?? "";
    const assessment = assessPubmaxxHandle(stored);
    return assessment.ok ? assessment.handle : "";
  } catch {
    return "";
  }
}

function AccountOnboardingForUser({
  auth,
  identityResolved,
  authBannedNotice,
  onDismissAuthBannedNotice,
}: {
  auth: AccountAuthSnapshot;
  identityResolved: boolean;
} & AccountOnboardingProps): React.JSX.Element | null {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const socialState = pathname === "/social" ? parseSocialShellSearch(searchParams.toString()) : null;
  const gatedRoute = pathname === "/login" || pathname === "/signin" || pathname === "/u/you" || pathname === "/plan"
    || /^\/(?:social|today|tonight|activity|messages)(?:\/|$)/.test(pathname ?? "")
    || /^\/u\/[^/]+\/people\/(?:followers|following)$/.test(pathname ?? "");
  const claimDeferred = pathname === AUTH_ACCOUNT_BANNED_TERMS_PATH || isCrewPagePath(pathname)
    || (socialState?.valid === true && socialState.tab === "discover") || !gatedRoute;
  const { user, signOut, switchAccount } = useAuth();
  const deviceAccounts = useDeviceAccounts();
  const [status, setStatus] = useState<
    "loading" | "needed" | "welcome" | "complete" | "unavailable"
  >("loading");
  const [claimedHandle, setClaimedHandle] = useState("");
  const [statusError, setStatusError] = useState(
    "Couldn't set up your account. Try again.",
  );
  const [statusAttempt, setStatusAttempt] = useState(0);
  const [handle, setHandle] = useState(suggestedHandle);
  const [availability, setAvailability] =
    useState<Availability>("idle");
  const [checkedHandle, setCheckedHandle] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(true);
  const dialogRef = useRef<HTMLElement>(null);
  const welcomeRef = useRef<HTMLElement>(null);

  const leaveAccount = useCallback(async (scope: SignOutScope) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await signOut(scope);
    } catch {
      if (active.current) setError(offlineOrMessage("Couldn't sign out. Try again."));
    } finally {
      if (active.current) setBusy(false);
    }
  }, [busy, signOut]);

  const retryStatus = useCallback(() => {
    setStatus("loading");
    setStatusAttempt((current) => current + 1);
  }, []);

  const finish = useCallback(() => {
    setStatus("complete");
    const currentUrl =
      typeof window !== "undefined" && typeof window.location?.href === "string"
        ? window.location.href
        : "";
    const returnTo = accountClaimReturnToFromUrl(currentUrl);
    if (returnTo && typeof window.location?.assign === "function") {
      window.location.assign(returnTo);
    }
  }, []);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  // A token refresh is the same account: it may not restart the status read
  // and reset the handle the person is typing. The read uses the newest token.
  const authRef = useRef(auth);
  useEffect(() => {
    authRef.current = auth;
  }, [auth]);
  const authUserId = auth.userId;

  useEffect(() => {
    if (!identityResolved) return;
    let activeLoad = true;
    const controller = new AbortController();
    void loadAccountOnboardingStatusWithRetry(
      (input, init) => accountBoundFetch(authRef.current, input, init),
      controller.signal,
    ).then(
      (result) => {
        if (!activeLoad) return;
        if (result.status === "interrupted") return;
        if (result.status === "unavailable") {
          // Fetch failed: never fall through to the claim form.
          setStatusError(result.error);
          setStatus("unavailable");
          return;
        }
        const serverHandle =
          typeof result.handle === "string"
            ? normalizeHandle(result.handle)
            : "";
        if (serverHandle) {
          try {
            syncDeviceHandle(window.localStorage, serverHandle);
          } catch {
            // Storage blocked: account ownership is still server-truth.
          }
          emitIdentityHandleChanged({
            ownerId: authUserId,
            handle: serverHandle,
          });
          // An account that already owns a handle is owed NOTHING on arrival.
          // It used to be met by a blocking owned-identity dialog whenever the
          // read came back incomplete. Mounted at the app root, the dialog then covered every tab, and
          // only React state ever dismissed it. Renaming lives in profile
          // editing; a missing private detail is asked for there too. Arrival
          // stays quiet either way. __tests__/accountOnboarding.test.ts pins it.
          finish();
          return;
        }
        if (result.status === "complete") {
          finish();
          return;
        }
        const suggestion = suggestedHandle();
        setHandle(suggestion);
        setCheckedHandle(null);
        setAvailability(suggestion ? "checking" : "idle");
        setStatus("needed");
      },
    );
    return () => {
      activeLoad = false;
      controller.abort();
    };
  }, [authUserId, finish, identityResolved, statusAttempt]);

  useReconnectRecovery(status === "unavailable", retryStatus);

  // The page under the steps can already be the one the person came for, and that page may never ask for a handle.
  const onboardingVisible = status === "welcome" || (status === "needed" && !claimDeferred);
  // The claim and the steps after it are two dialogs, each with its own trap.
  useFocusTrap(onboardingVisible && status === "needed", dialogRef, "strict-modal");
  useFocusTrap(onboardingVisible && status === "welcome", welcomeRef, "strict-modal");
  useEffect(() => {
    if (!onboardingVisible) return;
    (status === "welcome" ? welcomeRef : dialogRef).current?.focus({ preventScroll: true });
  }, [onboardingVisible, status]);

  useEffect(() => {
    if (availability !== "checking") return;
    const assessment = assessPubmaxxHandle(handle);
    if (!assessment.ok) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      // The check answers a signed-in account only, so it carries the bearer.
      void checkAccountHandleAvailability(
        assessment.handle,
        undefined,
        controller.signal,
      ).then((result) => {
        if (!active) return;
        if (result.status === "available") {
          setCheckedHandle(assessment.handle);
          setAvailability("available");
          return;
        }
        if (result.status === "taken") {
          setCheckedHandle(null);
          setAvailability("taken");
          return;
        }
        setCheckedHandle(null);
        setAvailability("idle");
        if (!controller.signal.aborted) setError(result.error);
      });
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [availability, handle]);

  const changeHandle = useCallback((value: string) => {
    const presented = presentedHandle(value);
    setHandle(presented);
    setCheckedHandle(null);
    setError(null);
    const assessment = assessPubmaxxHandle(presented);
    setAvailability(
      assessment.ok
        ? "checking"
        : assessment.reason === "reserved"
          ? "reserved"
          : presented
            ? "invalid"
            : "idle",
    );
  }, []);

  const submit = useCallback(
    async () => {
      if (!canSubmitCheckedHandle(handle, checkedHandle, availability) || busy) {
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const response = await accountBoundFetch(
          auth,
          "/api/identity/onboarding",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ handle }),
          },
        );
        const body = (await response.json().catch(() => ({}))) as {
          handle?: unknown;
          code?: unknown;
          error?: unknown;
          foundingMemberNumber?: unknown;
        };
        if (!active.current) return;
        if (!response.ok) {
          if (body.code === "already_has_handle") {
            // Server already owns a handle: never stay on the claim form, and
            // never answer with a rename field either. Adopt the handle the
            // server names and let the person get on with their night.
            const existing =
              typeof body.error === "string"
                ? body.error.match(/@([A-Za-z0-9_]+)/)?.[1]
                : null;
            if (existing) {
              const owned = normalizeHandle(existing);
              try {
                syncDeviceHandle(window.localStorage, owned);
              } catch {}
              emitIdentityHandleChanged({
                ownerId: auth.userId,
                handle: owned,
              });
              setError(null);
              finish();
              return;
            }
          }
          if (body.code === "taken") setAvailability("taken");
          if (body.code === "reserved") setAvailability("reserved");
          setCheckedHandle(null);
          setError(
            offlineOrMessage(errorMessageFrom(body, "Couldn't save that handle."))
          );
          return;
        }
        const claimed =
          typeof body.handle === "string" ? body.handle : handle;
        try {
          syncDeviceHandle(window.localStorage, claimed);
        } catch {
          // Account ownership is durable even when browser storage is blocked.
        }
        deferPasswordPrompt(auth.userId);
        emitIdentityHandleChanged({ ownerId: auth.userId, handle: claimed });
        const currentUrl = typeof window.location?.href === "string" ? window.location.href : "";
        const destination = accountClaimReturnToFromUrl(currentUrl) ?? currentUrl;
        const pubVisit = pendingPubVisit(safeLocalStorage(), destination, auth.userId);
        trackEvent("account_claimed", { source: pubVisit ? "pub" : "auth" });
        // This claim landed inside the first hundred. The event carries no
        // props: the number is unique to one account, so sending it would put
        // an account identifier in a payload that carries none.
        if (parseFoundingMemberNumber(body.foundingMemberNumber) !== null) {
          trackEvent("founding_grant");
        }
        if (pubVisit || planPubReturn(destination) || safePintDropDoorReturnTo(destination) || safePubSaveReturnTo(destination) ||
            hasPendingPlanShortlistVoteClaimReturn(currentUrl, safeLocalStorage(), auth.userId)) {
          finish();
          return;
        }
        // A new account meets its name, birthday and tips before it moves on.
        setClaimedHandle(claimed);
        setStatus("welcome");
      } catch {
        if (active.current) {
          setError(
            offlineOrMessage("Couldn't save that handle. Try again.")
          );
        }
      } finally {
        if (active.current) setBusy(false);
      }
    },
    [
      auth,
      availability,
      busy,
      checkedHandle,
      finish,
      handle,
    ],
  );

  const bannedNotice = authBannedNotice ? (
    <AuthAccountBannedNotice
      className={onboardingVisible ? "authCallbackNotice authCallbackNotice--inline" : undefined}
      onDismiss={onDismissAuthBannedNotice}
    />
  ) : null;
  if (status === "welcome") {
    return <NewAccountSteps dialogRef={welcomeRef} auth={auth} handle={claimedHandle} onDone={finish} />;
  }
  if (claimDeferred || status === "loading" || status === "complete") return bannedNotice;
  if (status === "unavailable") {
    return (
      <>
        {bannedNotice}
        <AccountOnboardingLoadError
          error={statusError}
          offline={typeof window !== "undefined" && window.navigator?.onLine === false}
          onRetry={retryStatus}
        />
      </>
    );
  }
  return (
    <AccountOnboardingForm
      dialogRef={dialogRef}
      handle={handle}
      availability={availability}
      busy={busy}
      error={error}
      accountActions={
        <div className="accountOnboardingAccount">
          {bannedNotice}
          {user?.email ? <p className="accountOnboardingPrivacy">Signed in as {user.email}</p> : null}
          <AccountDeviceControls
            handle={null}
            activeUserId={auth.userId}
            deviceAccounts={deviceAccounts}
            onSwitchAccount={async (userId) => {
              setBusy(true);
              try {
                return await switchAccount(userId);
              } finally {
                if (active.current) setBusy(false);
              }
            }}
            addAccountHref="/login?add=1"
            onSignOut={(scope) => void leaveAccount(scope)}
            signOutDisabled={busy}
            onNavigate={() => void leaveAccount("account")}
          />
        </div>
      }
      onHandleChange={changeHandle}
      onSubmit={() => void submit()}
    />
  );
}

export default function AccountOnboarding({
  authBannedNotice = false,
  onDismissAuthBannedNotice,
}: AccountOnboardingProps = {}): React.JSX.Element | null {
  const { user, loading, session, identityResolved } = useAuth();
  const subscribe = useCallback((onChange: () => void) =>
    subscribePlanAction(safeSessionStorage(), user?.id ?? "", onChange), [user?.id]);
  const planInProgress = useSyncExternalStore(
    subscribe,
    () => Boolean(user && planActionDefersHandleClaim(safeSessionStorage(), user.id)),
    () => false,
  );
  const sessionAccessToken = session?.access_token ?? null;
  const sessionUserId = session?.user.id ?? null;
  const auth = useMemo(
    () => {
      if (!sessionAccessToken || !sessionUserId) return null;
      return captureAccountAuth(user?.id ?? null, {
        access_token: sessionAccessToken,
        user: { id: sessionUserId },
      });
    },
    [sessionAccessToken, sessionUserId, user?.id],
  );
  if (loading || !user || !auth || typeof document === "undefined" || planInProgress) {
    return authBannedNotice ? <AuthAccountBannedNotice onDismiss={onDismissAuthBannedNotice} /> : null;
  }
  return createPortal(
    <AccountOnboardingForUser
      key={user.id}
      auth={auth}
      identityResolved={identityResolved}
      authBannedNotice={authBannedNotice}
      onDismissAuthBannedNotice={onDismissAuthBannedNotice}
    />,
    document.body,
  );
}
