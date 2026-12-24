"use client";

import { FormEvent, useId, useState, useSyncExternalStore } from "react";
import Link from "next/link";

import AuthAccountBannedNotice from "@/components/auth/AuthAccountBannedNotice";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/button";
import { confirmPubVisit } from "@/lib/pubVisitReturn";
import { safeLocalStorage } from "@/lib/safeStorage";
import { safeAuthNext } from "@/lib/authRedirect";
import { ensureSupabaseBrowser } from "@/lib/authClient";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { persistSessionForResume } from "@/lib/authSessionResumeClient";
import {
  HANDLE_PASSWORD_GENERIC_ERROR,
  MIN_PASSWORD_LENGTH,
} from "@/lib/passwordPolicy";
import { trackEvent } from "@/lib/analytics";

const subscribeNever = () => () => {};

/**
 * False on the server and through hydration, true once React owns the page.
 * The toggle is painted on the server, so without this a tap that lands before
 * hydration opens nothing and is silently lost.
 */
function useHydrated(): boolean {
  return useSyncExternalStore(subscribeNever, () => true, () => false);
}

type HandlePasswordSignInProps = {
  disabled?: boolean;
  /**
   * Where to land once the session is live. This form signs in without
   * navigating, so a page that was handed a `?from=` (a share link's
   * /add/<handle>?auto=1, a nav hand-off) has to say so or the person is left
   * looking at the sign-in page they just used. Null keeps the old behaviour.
   */
  redirectTo?: string | null;
  /** The only form on the page: open from the start, with no way back to an email link. */
  alone?: boolean;
};

/**
 * The one line a failed attempt gets besides the error.
 *
 * It is shown on EVERY failure and never conditionally, because a line that
 * appeared only for an account with no password would answer "does this handle
 * exist" for anybody willing to read it. Said to everybody it leaks nothing,
 * and it is still the true way out for the person it is written for.
 */
const NO_PASSWORD_GUIDANCE =
  "No password yet? Sign in with your email link and create one from your profile.";

/**
 * Land the fresh session on the destination the page was handed, through the
 * one boundary every other auth entry point already uses. `safeAuthNext`
 * re-parses the value as a URL, so a shape the browser would resolve off-site
 * (a tab or newline hidden inside `/\t/evil.example`) comes back as "/" rather
 * than sending somebody who just typed a password to a stranger's page.
 */
export function navigateAfterHandlePasswordSignIn(
  redirectTo: string | null | undefined,
  location: Pick<Location, "origin" | "assign">,
  userId?: string,
): void {
  if (!redirectTo) return;
  const next = safeAuthNext(redirectTo, location.origin);
  confirmPubVisit(safeLocalStorage(), next, userId);
  location.assign(next);
}

export default function HandlePasswordSignIn({
  disabled = false,
  redirectTo = null,
  alone = false,
}: HandlePasswordSignInProps): React.JSX.Element {
  const { configured } = useAuth();
  const passwordId = useId();
  const [open, setOpen] = useState(alone);
  const [handle, setHandle] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banned, setBanned] = useState(false);
  const hydrated = useHydrated();

  if (!configured) return <></>;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    setError(null);
    setBanned(false);
    setBusy(true);
    trackEvent("sign_in_initiated", { provider: "handle_password" });

    try {
      const res = await fetch("/api/auth/handle-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle, password }),
      });
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;

      if (!res.ok) {
        if (body.code === "ACCOUNT_BANNED") {
          setBanned(true);
          return;
        }
        setError(
          offlineOrMessage(errorMessageFrom(body, HANDLE_PASSWORD_GENERIC_ERROR))
        );
        return;
      }

      const session =
        body.status === "signed_in" &&
        typeof body.session === "object" &&
        body.session
          ? (body.session as { access_token?: unknown; refresh_token?: unknown })
          : null;

      if (
        !session ||
        typeof session.access_token !== "string" ||
        typeof session.refresh_token !== "string"
      ) {
        setError("Sign-in did not finish. Try again.");
        return;
      }

      const supabase = await ensureSupabaseBrowser();
      if (!supabase) {
        setError("Sign-in is not configured on this build.");
        return;
      }

      const { withTabSignIn } = await import("@/lib/planPushRegistration");
      const { data, error: sessionError } = await withTabSignIn(session.access_token, () => supabase.auth.setSession({
        access_token: session.access_token as string,
        refresh_token: session.refresh_token as string,
      }));
      if (sessionError) {
        setError("Sign-in did not finish. Try again.");
        return;
      }

      void persistSessionForResume({
        access_token: session.access_token,
        refresh_token: session.refresh_token,
      });

      // A full assignment rather than a router push: the destination may be a
      // server-rendered surface that has to read the fresh session, and the
      // auth events have already run against this document.
      navigateAfterHandlePasswordSignIn(redirectTo, window.location, data?.session?.user.id);
    } catch {
      setError(
        offlineOrMessage("Sign-in did not finish. Try again.")
      );
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        className="loginPageQuietLink loginPageHandlePasswordToggle"
        data-testid="e2e-login-toggle"
        disabled={!hydrated || disabled || busy}
        onClick={() => setOpen(true)}
      >
        Sign in with handle and password
      </button>
    );
  }

  return (
    <form
      className="loginPageHandlePassword"
      method="post"
      autoComplete="on"
      onSubmit={onSubmit}
      aria-label="Sign in with handle and password"
    >
      <h2 className="loginPageHandlePasswordTitle">Sign in with handle and password</h2>
      <label className="loginPageHandlePasswordField">
        Handle
        <input
          type="text"
          name="username"
          data-testid="e2e-login-handle"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          pattern="[A-Za-z0-9_]{3,30}"
          required
          disabled={busy || disabled}
          value={handle}
          onChange={(event) => setHandle(event.target.value)}
        />
      </label>
      <div className="loginPageHandlePasswordField">
        <div className="loginPagePasswordLabel">
          <label htmlFor={passwordId}>Password</label>
          <Link href="/auth/forgot-password" className="loginPageQuietLink">Forgot password?</Link>
        </div>
        <input
          id={passwordId}
          type="password"
          name="password"
          data-testid="e2e-login-password"
          autoComplete="current-password"
          minLength={MIN_PASSWORD_LENGTH}
          required
          disabled={busy || disabled}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
      <div className="loginPageHandlePasswordActions">
        <Button
          type="submit"
          variant={alone ? "primary" : "secondary"}
          size={alone ? "large" : "default"}
          shape={alone ? "pill" : "default"}
          data-testid="e2e-login-submit"
          disabled={busy || disabled}
        >
          {busy ? "Signing in…" : "Sign in"}
        </Button>
        {alone ? null : (
          <button
            type="button"
            className="loginPageQuietLink"
            disabled={busy}
            onClick={() => {
              setOpen(false);
              setError(null);
              setBanned(false);
              setPassword("");
            }}
          >
            Back to email link
          </button>
        )}
      </div>
      {alone ? <p className="loginPageHandlePasswordGuidance">No password yet? Choose “Forgot password?” to set one.</p> : null}
      {banned ? <AuthAccountBannedNotice className="authError loginPageError" /> : null}
      {error ? (
        <>
          <p className="authError loginPageError" role="alert">
            {error}
          </p>
          {alone ? null : <p className="loginPageHandlePasswordGuidance">{NO_PASSWORD_GUIDANCE}</p>}
        </>
      ) : null}
    </form>
  );
}
