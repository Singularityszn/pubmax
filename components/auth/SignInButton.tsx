"use client";

// Google, Apple, Microsoft, and passwordless email sign-in, plus the signed-in
// account control and sign-out. The account control's parts load only once a
// session exists (SignedInAccountControl). Operation state stays here, so a
// sign-out still in flight keeps the sign-in buttons busy after the swap.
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

import { usePathname } from "next/navigation";
import { Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { LogIn, RotateCw } from "lucide-react";

import { useAuth, type SignOutScope } from "@/components/auth/authContext";
import type { SignedInAccountControlProps } from "@/components/auth/SignedInAccountControl";
import { lazyPanel, PARENT_SUSPENSE } from "@/components/map/lazyPanel";
import MagicLinkForm from "@/components/auth/MagicLinkForm";
import { hasSocialAuthProviders, type AuthStartResult } from "@/lib/authProviderAvailability";
import { readProviderAccountSignal, providerHasAnswered } from "@/lib/authProviderRevision";
import SocialSignInButtons from "@/components/auth/SocialSignInButtons";
import { isClerkProductSessionAvailable } from "@/lib/clerkAvailability";
import { trackEvent } from "@/lib/analytics";
import { prepareBrowserSignIn } from "@/lib/prepareBrowserSignIn";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import SignInNavLink from "@/components/auth/SignInNavLink";
import {
  AUTH_MENU_FOCUSABLE_SELECTOR,
  authMenuFocusBoundary,
} from "@/lib/authFocus";

const ACCOUNT_CONTROL_CHUNK_RELOAD_KEY = "pubmax:account-control-chunk-reload";

// A signed-in person whose account part did not arrive keeps an Account
// control in the same slot, never a sign-in invitation. Its tap fetches the
// part again, and a second failure reloads the page (lazyPanel).
function AccountControlRetry({ compact, rootRef, triggerRef, onReady, retry }: SignedInAccountControlProps & { retry: () => void }) {
  useLayoutEffect(() => { onReady?.(); }, [onReady]);
  const trigger = (
    <button
      type="button"
      ref={triggerRef}
      className="authCompactTrigger"
      onClick={retry}
      aria-label="Account options did not load. Try again"
    >
      <span className="authCompactIcon" aria-hidden="true"><RotateCw size={16} /></span>
      <span className="authCompactLabel"><span>Account</span></span>
    </button>
  );
  return (
    <div
      className={compact ? "authUser authUserNav authUserNavAccount" : "authUser"}
      ref={rootRef}
      data-auth-configured="true"
      data-auth-resolved="true"
    >
      {compact ? <div className="authCompact">{trigger}</div> : trigger}
    </div>
  );
}

const SignedInAccountControl = lazyPanel<SignedInAccountControlProps>(
  () => import("@/components/auth/SignedInAccountControl"),
  (props, retry) => <AccountControlRetry {...props} retry={retry} />,
  PARENT_SUSPENSE,
  ACCOUNT_CONTROL_CHUNK_RELOAD_KEY,
);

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

/** The neutral control drawn while nobody can yet say who this is. */
function pendingAccountControl(compact: boolean): React.JSX.Element {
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
  onSignInStart,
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
  onSignInStart?: () => string | undefined;
  next?: string;
}): React.JSX.Element | null {
  const {
    user,
    configured,
    clerkIntegrationConfigured,
    socialProviders,
    signInWithGoogle,
    signInWithApple,
    signInWithMicrosoft,
    signInWithEmail,
    cancelAuthAttempt,
    signOut,
    supabaseAuthState,
  } = useAuth();
  const clientHydrated = useSyncExternalStore(
    subscribeClientHydration,
    readClientHydration,
    readServerHydration,
  );
  const pathname = usePathname();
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
  // A popover belongs to the side it was opened on. A sign-in or sign-out
  // closes it, so neither menu opens by itself. A switch between two accounts
  // keeps the account menu open.
  const signedInSide = Boolean(user);
  const [openFor, setOpenFor] = useState<{ signedIn: boolean } | null>(null);
  const menuOpen = openFor !== null && openFor.signedIn === signedInSide;
  const setMenuOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    setOpenFor((previous) => {
      const open = previous !== null && previous.signedIn === signedInSide;
      return (typeof next === "function" ? next(open) : next) ? { signedIn: signedInSide } : null;
    });
  }, [signedInSide]);
  const [phoneLogin, setPhoneLogin] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);
  const menuId = useId();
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
  }, [menuOpen, setMenuOpen]);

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

  // The signed-in and signed-out controls are different nodes, so the swap
  // removes the focused one. When focus was on this control and nothing else
  // took it, it moves to the control that replaced it.
  const focusInside = useRef(false);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      focusInside.current = Boolean(rootRef.current && event.target instanceof Node && rootRef.current.contains(event.target));
    };
    // Chrome fires focusout while it removes the focused node, so the check
    // waits: a node still connected afterwards means focus truly left.
    const onFocusOut = (event: FocusEvent) => {
      const target = event.target;
      if (event.relatedTarget || !(target instanceof Node)) return;
      setTimeout(() => { if (target.isConnected) focusInside.current = false; }, 0);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);
  const restoreFocus = useCallback(() => {
    if (!focusInside.current) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    triggerRef.current?.focus();
  }, []);
  const accountKey = user?.id ?? null;
  useLayoutEffect(() => { restoreFocus(); }, [accountKey, restoreFocus]);

  const onProviderSignIn = useCallback(async (
    provider: "google" | "apple" | "microsoft",
    start: (next?: string, priceDraft?: string) => Promise<AuthStartResult>,
  ) => {
    const operation = Symbol();
    const accountSignal = readProviderAccountSignal();
    operationRef.current = operation;
    const ownsOperation = () => mountedRef.current && operationRef.current === operation;
    const draft = onSignInStart?.();
    trackEvent("sign_in_initiated", { provider });
    setBusy(provider);
    setError(null);
    // While the page leaves for the provider the controls stay busy; a
    // back-forward cache restore releases them.
    let navigating = false;
    try {
      const { error: signInError, navigating: leaving } = await (draft ? start(next, draft) : start(next));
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
  }, [next, onSignInStart]);

  const sendEmailLink = useCallback(
    (email: string) => {
      const draft = onSignInStart?.();
      if (draft) return signInWithEmail(email, next, draft);
      return next ? signInWithEmail(email, next) : signInWithEmail(email);
    },
    [signInWithEmail, next, onSignInStart],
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
    [setMenuOpen, signOut],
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
  // Until its part arrives, the control holds the same neutral placeholder as
  // an unresolved session, so it never reads as signed out.
  if (user) {
    return (
      <Suspense fallback={pendingAccountControl(compact)}>
        <SignedInAccountControl
          compact={compact}
          clientHydrated={clientHydrated}
          menuId={menuId}
          menuOpen={menuOpen}
          onToggleMenu={() => setMenuOpen((open) => !open)}
          onCloseMenu={() => setMenuOpen(false)}
          rootRef={rootRef}
          menuRef={menuRef}
          triggerRef={triggerRef}
          busy={busy !== null}
          error={error}
          onSignOut={(scope) => void onSignOut(scope)}
          onReady={restoreFocus}
        />
      </Suspense>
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
    return pendingAccountControl(compact);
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
          <SignInNavLink
            fallbackPath={pathname}
            className="authCompactTrigger"
            ariaLabel="Sign in"
          >
            <span className="authCompactIcon">
              <LogIn size={16} aria-hidden="true" />
            </span>
            <span className="authCompactLabel">
              <span>Sign in</span>
            </span>
          </SignInNavLink>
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
                <SignInNavLink
                  fallbackPath={pathname}
                  fullPage
                  className="authMagicLinkCancel"
                  onPress={() => setMenuOpen(false)}
                >
                  Open full sign-in page
                </SignInNavLink>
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
