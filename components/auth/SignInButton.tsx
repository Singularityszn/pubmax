"use client";

// Google, Apple, Microsoft, and passwordless email sign-in, plus signed-in account controls.
// sign-out control.
//
// ──────────────────────────────────────────────────────────────────────────
// OWNER MANUAL STEPS (required for any provider button to actually log anyone in):
//
// Full checklist: docs/DEPLOYMENT.md, "Browser sign-in".
// IdP redirect URI is always https://<project-ref>.supabase.co/auth/v1/callback.
// Canonical callback and Supabase URL allowlist are owned by that checklist.
//
// Provider buttons appear only after the configured identity provider says
// that provider is enabled. The selected provider is checked again on click,
// so stale capability state cannot strand someone on a raw provider error.
// ──────────────────────────────────────────────────────────────────────────

import AccountErrorNotice from "@/components/auth/AccountErrorNotice";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { LogIn } from "lucide-react";

import { useAuth, type SignOutScope } from "@/components/auth/authContext";
import HandleAvatar from "@/components/profile/HandleAvatar";
import AccountMenu from "@/components/auth/AccountMenu";
import ClerkAccountSlot from "@/components/auth/ClerkAccountSlot";
import MagicLinkForm from "@/components/auth/MagicLinkForm";
import { hasSocialAuthProviders, type AuthStartResult } from "@/lib/authProviderAvailability";
import { readProviderAccountSignal, providerHasAnswered } from "@/lib/authProviderRevision";
import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";
import SocialSignInButtons from "@/components/auth/SocialSignInButtons";
import { useDeviceAccounts } from "@/components/auth/useDeviceAccounts";
import { isClerkProductSessionAvailable } from "@/lib/clerkAvailability";
import { trackEvent } from "@/lib/analytics";
import { prepareBrowserSignIn } from "@/lib/prepareBrowserSignIn";
import { displayHandle, handleOnly } from "@/lib/handleDisplay";
import { authAvatarInitials } from "@/lib/authAvatarInitials";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import {
  ARRIVAL_FROM_PARAM,
  LOGIN_ADD_ACCOUNT_PARAM,
  signInPageHref,
  signInPageHrefFromLocation,
} from "@/lib/arrivalWelcome";
import {
  AUTH_MENU_FOCUSABLE_SELECTOR,
  authMenuFocusBoundary,
} from "@/lib/authFocus";

/** Phone band: full-page /login instead of the nav popover. */
const PHONE_LOGIN_MEDIA = "(max-width: 640px)";

function subscribeClientHydration(): () => void {
  return () => {};
}

function readClientHydration(): boolean {
  return true;
}

function readServerHydration(): boolean {
  return false;
}

/**
 * Hand the page they are standing on to /login, so signing in returns them to
 * it instead of parking them on the account surface. Read at click time, not at
 * render, so the link is right on whichever page the nav happens to be on.
 */
/**
 * The same page, told that the arriving person already has a session and wants a
 * second account. Without the flag /login answers the signed-in card, so the
 * switcher's Add account would land somewhere with no form on it.
 */
function addAccountLoginHref(pathname: string | null): Route {
  const params = new URLSearchParams({ [LOGIN_ADD_ACCOUNT_PARAM]: "1" });
  if (pathname && pathname.startsWith("/")) {
    params.set(ARRIVAL_FROM_PARAM, pathname);
  }
  return `/login?${params.toString()}`;
}

/**
 * What the nav may call this person, from the three sources that know: the
 * public profile they authored, the identity provider that signed them in, and
 * the handle they claimed. The email is the last resort for the trigger's
 * accessible name and never the card's name, and never the letter on the chip:
 * a person who claimed a handle is not the first letter of their login.
 */
function accountIdentity(
  metadata: Record<string, unknown>,
  email: string | undefined,
  handle: string | null,
  card: { displayName?: string; avatarUrl?: string } | null,
): { navName: string; cardName: string; avatar: string } {
  const providerName =
    (typeof metadata.full_name === "string" && metadata.full_name)
    || (typeof metadata.name === "string" && metadata.name)
    || "";
  return {
    navName:
      card?.displayName
      || providerName
      || (handle ? displayHandle(handle) : "")
      || email
      || "Signed in",
    cardName: card?.displayName || providerName || (handle ? handleOnly(handle) : "Your account"),
    avatar: card?.avatarUrl ?? "",
  };
}

function authMenuCanShow({
  compact,
  phoneLogin,
  signedIn,
  available,
}: { compact: boolean; phoneLogin: boolean; signedIn: boolean; available: boolean }): boolean {
  return compact && (signedIn || !phoneLogin) && available;
}

export default function SignInButton({
  compact = false,
  primaryAction = false,
  next,
}: {
  /**
   * Nav-host mode (SiteNav + landing top bar). The two full "Continue with …"
   * provider buttons only fit alongside a full link row on very wide screens —
   * below that they crowded the nav links into unreadable fragments (1440px)
   * or overflowed the bar at 390px. Compact hosts render a single "Sign in"
   * disclosure that opens the labelled provider buttons in a small popover;
   * the inline pair returns only where it genuinely fits (auth.css ≥1680px).
   * Standalone hosts (signed-out empty states) keep the full pair as before.
   */
  compact?: boolean;
  primaryAction?: boolean;
  next?: string;
}): React.JSX.Element | null {
  const {
    user,
    configured,
    handle: accountHandle,
    clerkIntegrationConfigured,
    socialProviders,
    signInWithGoogle,
    signInWithApple,
    signInWithMicrosoft,
    signInWithEmail,
    cancelAuthAttempt,
    signOut,
    supabaseAuthState,
    switchAccount,
  } = useAuth();
  const clientHydrated = useSyncExternalStore(
    subscribeClientHydration,
    readClientHydration,
    readServerHydration,
  );
  // ONE live read of the remembered-account lane on the page. The card derives
  // its list and its sign-out scope from this, so neither can drift.
  const deviceAccounts = useDeviceAccounts();
  const pathname = usePathname();
  const signInHref = pathname ? signInPageHref(pathname) : "/login";
  const addAccountHref = addAccountLoginHref(pathname);
  const [busy, setBusy] = useState<"google" | "apple" | "microsoft" | "out" | null>(null);
  const operationRef = useRef<symbol | null>(null);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      operationRef.current = null;
    };
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [phoneLogin, setPhoneLogin] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);
  const menuId = useId();
  const preserveReturnRoute = (event: { preventDefault(): void }) => {
    event.preventDefault();
    window.location.assign(signInPageHrefFromLocation(window.location, pathname ?? "/"));
  };
  const refreshSignInHref = (event: { currentTarget: HTMLAnchorElement }) => {
    event.currentTarget.href = signInPageHrefFromLocation(window.location, pathname ?? "/");
  };
  // Clerk does not mint the Supabase session that owns PUBMAXX identity. Its
  // secondary controls stay behind an established product session until that
  // provider bridge exists end to end.
  const clerkSessionAvailable = isClerkProductSessionAvailable(
    user,
    clerkIntegrationConfigured,
  );
  const menuVisible = menuOpen && authMenuCanShow({ compact, phoneLogin, signedIn: Boolean(user), available: configured || clerkSessionAvailable });
  useDismissOnEscape(menuVisible, () => {
    setMenuOpen(false);
    triggerRef.current?.focus();
  }, menuRef);

  // Phone viewports own a full /login page. Desktop keeps the compact popover.
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(PHONE_LOGIN_MEDIA);
    const apply = () => setPhoneLogin(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);

  // A provider can navigate away while its promise is pending. BFCache can
  // restore that busy state, so a persisted pageshow supersedes its operation.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        operationRef.current = null;
        cancelAuthAttempt({ keepEmailLink: true });
        setBusy(null);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [cancelAuthAttempt]);

  // Light-dismiss for the compact popover: outside pointer-down or Escape.
  // Listeners only exist while the menu is open, so this costs nothing when
  // closed and never runs for the non-compact (standalone) variant. Tab/
  // Shift+Tab are trapped between the two provider buttons while the popover
  // is open, so keyboard focus can't silently escape into the nav links
  // behind it (issue #215).
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && event.target instanceof Node && !root.contains(event.target)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        const focusables = menuRef.current?.querySelectorAll<HTMLElement>(
          AUTH_MENU_FOCUSABLE_SELECTOR,
        );
        if (!focusables || focusables.length === 0) return;
        const target = authMenuFocusBoundary(
          Array.from(focusables),
          document.activeElement instanceof HTMLElement ? document.activeElement : null,
          event.shiftKey,
        );
        if (target) {
          event.preventDefault();
          target.focus();
        }
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  // Initial focus: move into the popover (first provider button) the moment
  // it opens, so keyboard/AT users land somewhere useful instead of on an
  // invisible menu (issue #215).
  useEffect(() => {
    if (!menuOpen) return;
    const first = menuRef.current?.querySelector<HTMLElement>(AUTH_MENU_FOCUSABLE_SELECTOR);
    first?.focus();
  }, [menuOpen]);

  // Return focus to the trigger whenever the popover closes — but only if
  // nothing else already claimed focus (e.g. the user clicked a nav link to
  // dismiss it, which focuses that link and should keep it). Without this,
  // Escape/outside-dismiss while focus was on a provider button leaves focus
  // stranded on <body> once the menu unmounts (issue #215).
  useEffect(() => {
    if (wasOpenRef.current && !menuOpen) {
      const active = document.activeElement;
      if (!active || active === document.body) {
        triggerRef.current?.focus();
      }
    }
    wasOpenRef.current = menuOpen;
  }, [menuOpen]);

  // The owned avatar and public display name come from the same public profile
  // read the profile page uses. The chip wears the face and the card names the
  // person, so both ask on every page: a card read in the last minute is
  // answered from this tab's own snapshot, and the hook holds the answer against
  // the handle it is about, so a switch cannot leave the previous account's face
  // above the new account's @handle.
  const card = usePublicProfileCard(accountHandle);

  const onProviderSignIn = useCallback(async (
    provider: "google" | "apple" | "microsoft",
    start: (next?: string) => Promise<AuthStartResult>,
  ) => {
    const operation = Symbol();
    const accountSignal = readProviderAccountSignal();
    operationRef.current = operation;
    const ownsOperation = () => mountedRef.current && operationRef.current === operation;
    trackEvent("sign_in_initiated", { provider });
    setBusy(provider);
    setError(null);
    // While the page leaves for the provider the controls stay busy; a
    // back-forward cache restore releases them.
    let navigating = false;
    try {
      const { error: signInError, navigating: leaving } = await start(next);
      navigating = leaving === true && !signInError;
      if (ownsOperation() && !accountSignal.aborted && signInError) setError(signInError);
    } catch {
      if (ownsOperation() && !accountSignal.aborted) setError("Sign-in could not be started. Try again.");
    } finally {
      if (ownsOperation() && !navigating) {
        operationRef.current = null;
        setBusy(null);
      }
    }
  }, [next]);

  const sendEmailLink = useCallback(
    (email: string) => (next ? signInWithEmail(email, next) : signInWithEmail(email)),
    [signInWithEmail, next],
  );

  const onSignOut = useCallback(
    async (scope: SignOutScope = "account") => {
      // The menu was opened as the ACCOUNT menu. Once the person chose Sign
      // out it has done its job, and leaving it open would re-render the same
      // popover as the SIGNED-OUT one: a sign-in form that opened by itself.
      setMenuOpen(false);
      const operation = Symbol();
      operationRef.current = operation;
      setBusy("out");
      setError(null);
      try {
        await signOut(scope);
      } catch {
        if (mountedRef.current) { setError("Could not sign out. Check your connection and try again."); setMenuOpen(true); }
      } finally {
        if (mountedRef.current && operationRef.current === operation) {
          operationRef.current = null;
          setBusy(null);
        }
      }
    },
    [signOut],
  );

  if (!configured && !clerkSessionAvailable) {
    return (
      <span
        hidden
        data-auth-configured="false"
        data-auth-resolved={clientHydrated ? "true" : "false"}
        data-auth-empty="true"
      />
    );
  }

  // A user in context is signed-in even while the rest of bootstrap finishes,
  // so a hard reload of a cached document can paint Account as soon as the
  // session is known.
  if (user) {
    const { navName: name, cardName, avatar } = accountIdentity(
      (user.user_metadata ?? {}) as Record<string, unknown>,
      user.email,
      accountHandle,
      card,
    );
    const avatarControl = (
      <HandleAvatar
        key={`${user.id}:${accountHandle ?? ""}`}
        handle={accountHandle ?? ""}
        avatarUrl={avatar}
        displayName={name}
        initials={authAvatarInitials(name)}
        className="authAvatarFallback"
        imageClassName="authAvatar"
        size={28}
        decorativeInitials
      />
    );

    if (compact) {
      // The card names the person, not their login. A claimed handle is the
      // identity PUBMAXX knows them by, so it leads; the email is account
      // plumbing and sits quietly at the foot. Without a claimed handle the
      // links point at /u/you, which is the claim surface itself.
      return (
        <div
          className="authUser authUserNav authUserNavAccount"
          ref={rootRef}
          data-auth-configured="true"
          data-auth-resolved={clientHydrated ? "true" : "false"}
        >
          <div className="authCompact">
            <button
              type="button"
              ref={triggerRef}
              className="authCompactTrigger"
              onClick={() => setMenuOpen((open) => !open)}
              aria-expanded={menuOpen}
              aria-controls={menuId}
              aria-haspopup="true"
              aria-label={`Account options for ${name}`}
            >
              <span className="authCompactIcon" aria-hidden="true">{avatarControl}</span>
              <span className="authCompactLabel">
                <span>Account</span>
              </span>
            </button>
            <AccountErrorNotice error={error} />
            {menuOpen ? (
              <AccountMenu
                id={menuId}
                menuRef={menuRef}
                name={cardName}
                handle={accountHandle}
                {...(user.email ? { email: user.email } : {})}
                {...(avatar ? { avatarUrl: avatar } : {})}
                signOutDisabled={busy !== null}
                onSignOut={(scope) => void onSignOut(scope)}
                onNavigate={() => setMenuOpen(false)}
                activeUserId={user.id}
                deviceAccounts={deviceAccounts}
                onSwitchAccount={switchAccount}
                addAccountHref={addAccountHref}
                extraControls={clerkSessionAvailable ? <ClerkAccountSlot /> : null}
              />
            ) : null}
          </div>
        </div>
      );
    }

    return (
      <div
        className="authUser"
        data-auth-configured="true"
        data-auth-resolved={clientHydrated ? "true" : "false"}
      >
        {avatarControl}
        <span className="authName">{name}</span>
        <button
          type="button"
          className="authSignOut"
          onClick={() => void onSignOut("account")}
          disabled={busy !== null}
        >
          Sign out
        </button>
        {clerkSessionAvailable ? <ClerkAccountSlot /> : null}
        <AccountErrorNotice error={error} />
      </div>
    );
  }

  // ONLY a settled signed-out answer may paint a sign-in invitation.
  //
  // This guarded `supabaseAuthState === "unresolved"` alone, which let the
  // OTHER not-told state through. `unavailable` is set when the auth client
  // cannot load (AuthProvider: "say nothing about the viewer and stop the
  // ceiling from saying it for us"), and the likeliest cause is a stale
  // document, which is exactly what `/` is: it is CDN-cached and prerendered,
  // so a long-lived session resolves entirely in the browser. A drinker signed
  // in weeks ago therefore met "Sign in" in the header while the You tab, which
  // goes through the seam, knew the account perfectly well.
  //
  // `useViewerSession` is that seam and is already tri-state, so the header now
  // reads the same authority as every door #1302 fixed. Reaching here means the
  // signed-in branch above did not return, so the phase is unresolved or
  // signed-out, and only the latter may speak.
  if (!providerHasAnswered(supabaseAuthState) && !clerkSessionAvailable) {
    if (compact) {
      return (
        <span
          className="authUser authUserNav authCompactPending"
          aria-hidden="true"
          inert
          data-auth-configured="true"
          data-auth-resolved="false"
          data-auth-empty="true"
        >
          <span className="authCompact">
            <span className="authCompactTrigger">
              <span className="authCompactIcon" />
              <span className="authCompactLabel" />
            </span>
          </span>
        </span>
      );
    }
    return (
      <span
        hidden
        data-auth-configured="true"
        data-auth-resolved="false"
        data-auth-empty="true"
      />
    );
  }

  const hasSocialProviders = hasSocialAuthProviders(socialProviders);
  // Magic links belong to Supabase. Social buttons belong to whichever
  // configured identity provider owns the capability read.
  const socialOptions = (fullLabels = false) =>
    configured || clerkSessionAvailable ? (
      <SocialSignInButtons
        availability={socialProviders}
        disabled={busy !== null}
        onGoogle={() => onProviderSignIn("google", signInWithGoogle)}
        onApple={() => onProviderSignIn("apple", signInWithApple)}
        onMicrosoft={() => onProviderSignIn("microsoft", signInWithMicrosoft)}
        fullLabels={fullLabels}
      />
    ) : null;
  const supabaseOptions = configured ? (
    <>
      {socialOptions()}
      <MagicLinkForm
        disabled={busy !== null}
        primaryAction={primaryAction}
        hasSocialProviders={hasSocialProviders}
        signInWithEmail={sendEmailLink}
        cancelAuthAttempt={cancelAuthAttempt}
      />
    </>
  ) : (
    socialOptions()
  );
  const options = (
    <div className="authOptions">
      {supabaseOptions}
    </div>
  );

  if (!compact) {
    return (
      <div
        className="authUser"
        data-auth-configured="true"
        data-auth-resolved={clientHydrated ? "true" : "false"}
      >
        {options}
        {error ? (
          <span className="authError" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    );
  }

  // Compact nav host: phone goes to the dedicated /login page; desktop keeps
  // the disclosure so the nav links never get crowded or clipped.
  if (phoneLogin) {
    return (
      <div
        className="authUser authUserNav"
        data-auth-configured="true"
        data-auth-resolved={clientHydrated ? "true" : "false"}
      >
        <div className="authCompact">
          <Link<string>
            prefetch={false}
            href={signInHref}
            className="authCompactTrigger"
            aria-label="Sign in"
            onClick={refreshSignInHref}
            onContextMenu={refreshSignInHref}
            onNavigate={preserveReturnRoute}
          >
            <span className="authCompactIcon">
              <LogIn size={16} aria-hidden="true" />
            </span>
            <span className="authCompactLabel">
              <span>Sign in</span>
            </span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      className="authUser authUserNav"
      ref={rootRef}
      data-auth-configured="true"
      data-auth-resolved={clientHydrated ? "true" : "false"}
    >
      <div className="authCompact">
        <button
          type="button"
          ref={triggerRef}
          className="authCompactTrigger"
          disabled={!clientHydrated}
          onClick={() => {
            // Desktop fast path: popover. Also expose the full page as a link
            // inside the menu for anyone who wants the dedicated surface.
            if (!menuOpen && configured) prepareBrowserSignIn();
            setMenuOpen((open) => !open);
          }}
          aria-expanded={menuOpen}
          aria-controls={menuId}
          aria-haspopup="true"
          aria-label="Sign in"
        >
          <span className="authCompactIcon">
            <LogIn size={16} aria-hidden="true" />
          </span>
          {/* Visually hidden on the densest tablet band (auth.css ≤900px);
              the aria-label above keeps the accessible name either way. */}
          <span className="authCompactLabel">
            <span>Sign in</span>
          </span>
        </button>
        {menuOpen ? (
          <div className="authMenu" id={menuId} aria-label="Sign in options" ref={menuRef}>
            {configured || clerkSessionAvailable ? (
              <>
                {socialOptions(true)}
                {configured ? (
                  <MagicLinkForm
                    disabled={busy !== null}
                    hasSocialProviders={hasSocialProviders}
                    signInWithEmail={sendEmailLink}
                    cancelAuthAttempt={cancelAuthAttempt}
                  />
                ) : null}
                <Link<string>
                  prefetch={false}
                  href={signInHref}
                  className="authMagicLinkCancel"
                  onClick={(event) => {
                    setMenuOpen(false);
                    refreshSignInHref(event);
                  }}
                  onContextMenu={refreshSignInHref}
                  onNavigate={(event) => {
                    setMenuOpen(false);
                    preserveReturnRoute(event);
                  }}
                >
                  Open full sign-in page
                </Link>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      {error ? (
        <span className="authError" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
