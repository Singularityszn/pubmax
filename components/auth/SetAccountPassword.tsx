"use client";

import Link from "next/link";
import { FormEvent, useEffect, useId, useState } from "react";

import { LOGIN_ADD_ACCOUNT_PARAM } from "@/lib/arrivalWelcome";
import { useAuth } from "@/components/auth/AuthProvider";
import PasswordPolicyHint from "@/components/auth/PasswordPolicyHint";
import {
  AuthActionSessionError,
  authedActionFetch,
} from "@/lib/authedFetch";
import { ensureSupabaseBrowser } from "@/lib/authClient";
import { persistSessionForResume } from "@/lib/authSessionResumeClient";
import { readAuthedIdentity } from "@/lib/currentIdentityRead";
import {
  CURRENT_PASSWORD_WRONG_CODE,
  MIN_PASSWORD_LENGTH,
  PASSWORD_CHANGE_GENERIC_ERROR,
  PASSWORD_CURRENT_MISSING_ERROR,
  PASSWORD_CURRENT_WRONG_ERROR,
  checkPassword,
  passwordSavedBeforeFailure,
} from "@/lib/passwordPolicy";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { Button } from "@/components/ui/button";

/**
 * Create or change the password on the signed-in account.
 *
 * SIGNED-IN ONLY. The server binds every password mutation to the caller's
 * verified account and a one-use database proof. An existing password also
 * requires a fresh password grant, whose session replaces and revokes the
 * older browser session after the change.
 *
 * The password is Supabase auth's. Our server relays it to GoTrue inside this
 * operation, but never stores or logs it.
 *
 * `hasPassword` is TRI-STATE (`/api/identity/handle/current`): null means the
 * read could not answer, and then no password surface renders.
 *
 * The form is keyed by account, so a typed password never reaches another one.
 */
export default function SetAccountPassword(): React.JSX.Element {
  const { user } = useAuth();
  return <AccountPasswordForm key={user?.id} />;
}

function AccountPasswordForm(): React.JSX.Element | null {
  const { configured, user, identityResolved } = useAuth();
  const [hasHandle, setHasHandle] = useState(false);
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  /** The account the answer is about. A failed later check keeps that answer. */
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [signInFor, setSignInFor] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A first password turns the card into the collapsed change form. It opens
  // once on that save, so the confirmation is not hidden inside a closed
  // disclosure. The person can still close it.
  const [changeOpen, setChangeOpen] = useState(false);
  const hintId = useId();

  useEffect(() => {
    if (!user || !identityResolved) {
      void Promise.resolve().then(() => {
        setHasHandle(false);
        setHasPassword(null);
        setLoadedFor(null);
      });
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await readAuthedIdentity(user.id);
        if (!res.ok) return;
        const body = (res.body ?? {}) as {
          handle?: string | null;
          hasPassword?: boolean | null;
        };
        if (!cancelled && typeof body.hasPassword === "boolean") {
          setHasHandle(typeof body.handle === "string" && body.handle.length > 0);
          setHasPassword(body.hasPassword);
          setLoadedFor(user.id);
        }
      } catch {
        // No answer. The form waits, or keeps the answer it has.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [identityResolved, user]);

  if (!configured || !user || !identityResolved || loadedFor !== user.id) return null;
  if (hasPassword === null) return null;

  if (signInFor === user.id) return (
    <div className="accountHubPassword">
      <p role="status">Your password is saved. Sign in with it to continue.</p>
      <Button asChild variant="secondary">
        <Link href={`/login?${LOGIN_ADD_ACCOUNT_PARAM}=1`} prefetch={false}>Sign in with your new password</Link>
      </Button>
    </div>
  );

  const userId = user.id;
  function saved(needsSignIn: boolean) {
    setCurrentPassword("");
    setPassword("");
    setConfirm("");
    setHasPassword(true);
    if (needsSignIn) {
      setSignInFor(userId);
      return;
    }
    setChangeOpen(true);
    setMessage("Password saved. You can sign in with your handle next time.");
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setMessage(null);
    setError(null);

    if (!hasHandle) {
      setError("Claim a handle before setting a password.");
      return;
    }
    const check = checkPassword(password);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    if (hasPassword === true && !currentPassword) {
      setError(PASSWORD_CURRENT_MISSING_ERROR);
      return;
    }

    let passwordSaved = false;
    setBusy(true);
    try {
      const response = await authedActionFetch(
        "/api/auth/change-password/verify",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            password,
            ...(hasPassword === true ? { currentPassword } : {}),
          }),
        },
        { requiresIdentity: true },
      );
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        if (passwordSavedBeforeFailure(body)) {
          saved(true);
          return;
        }
        // Only the route's own wrong-password code names the current password.
        // A 429 carries its own words; anything else is generic.
        if (
          response.status === 401 &&
          (body as { code?: unknown } | null)?.code === CURRENT_PASSWORD_WRONG_CODE
        ) {
          setError(PASSWORD_CURRENT_WRONG_ERROR);
        } else if (response.status === 429) {
          setError(errorMessageFrom(body, PASSWORD_CHANGE_GENERIC_ERROR));
        } else {
          setError(
            hasPassword === true
              ? PASSWORD_CHANGE_GENERIC_ERROR
              : errorMessageFrom(body, "Could not set your password. Try again."),
          );
        }
        return;
      }
      if (!body || typeof body !== "object" || !("saved" in body) || body.saved !== true) {
        setError(PASSWORD_CHANGE_GENERIC_ERROR);
        return;
      }
      passwordSaved = true;
      const session =
        "session" in body
          ? (body.session as {
              access_token?: unknown;
              refresh_token?: unknown;
            } | null)
          : null;
      if (hasPassword === true) {
        if (
          typeof session?.access_token !== "string"
          || typeof session.refresh_token !== "string"
        ) {
          saved(true);
          return;
        }
        const supabase = await ensureSupabaseBrowser();
        if (!supabase) {
          saved(true);
          return;
        }
        const installed = await supabase.auth.setSession({
          access_token: session.access_token,
          refresh_token: session.refresh_token,
        });
        if (installed.error) {
          saved(true);
          return;
        }
        void persistSessionForResume({
          access_token: session.access_token,
          refresh_token: session.refresh_token,
        });
      }
      saved(false);
    } catch (error) {
      if (passwordSaved) {
        saved(true);
        return;
      }
      setError(
        error instanceof AuthActionSessionError
          ? error.message
          : hasPassword === true
            ? PASSWORD_CHANGE_GENERIC_ERROR
            : "Could not set your password. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  // Only a read that ANSWERED may name a state. A create-flavoured heading over
  // an account that already has one would read as "yours has gone".
  const heading =
    hasPassword === true ? "Change password" : "Create password";
  const intro =
    hasPassword === true
      ? "Pick a new password for signing in with your handle."
      : "You sign in with an email link. Add a password and you can use your handle instead.";

  const passwordForm = (
    <form
      className={`accountHubPassword${hasPassword === false ? " accountHubPasswordOwed" : ""}`}
      method="post"
      autoComplete="on"
      onSubmit={onSubmit}
      aria-label={hasPassword === true ? heading : undefined}
    >
      {/* The change form sits under a summary that already says "Change
          password", so repeating it as a heading printed it twice. */}
      {hasPassword === true ? null : <h3>{heading}</h3>}
      <p>{intro}</p>
      {hasPassword === true ? (
        <label>
          Current password
          <input
            type="password"
            name="current-password"
            autoComplete="current-password"
            value={currentPassword}
            disabled={busy}
            onChange={(event) => setCurrentPassword(event.target.value)}
            required
          />
        </label>
      ) : null}
      <label>
        {hasPassword === true ? "New password" : "Password"}
        <input
          type="password"
          name="new-password"
          autoComplete="new-password"
          aria-describedby={hintId}
          minLength={MIN_PASSWORD_LENGTH}
          value={password}
          disabled={busy}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
      </label>
      <PasswordPolicyHint value={password} id={hintId} />
      <label>
        Confirm password
        <input
          type="password"
          name="new-password-confirmation"
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          value={confirm}
          disabled={busy}
          onChange={(event) => setConfirm(event.target.value)}
          required
        />
      </label>
      <Button variant="secondary" type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save password"}
      </Button>
      {message ? (
        <p className="accountHubMessage" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="accountHubMessage accountHubPasswordError" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );

  return hasPassword === true ? (
    <details
      className="accountHubPasswordChange"
      open={changeOpen}
      onToggle={(event) => setChangeOpen(event.currentTarget.open)}
    >
      <summary>Change password</summary>
      {passwordForm}
    </details>
  ) : (
    passwordForm
  );
}
