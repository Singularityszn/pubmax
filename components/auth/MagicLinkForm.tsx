"use client";

import { useCallback, useId, useState, type Ref } from "react";
import { formFieldValue } from "@/lib/formFieldValue";
import { Mail } from "lucide-react";
import Link from "next/link";

import { useDesktopApp } from "@/components/auth/useDesktopApp";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { prepareBrowserSignIn, prepareBrowserSignInFromKey } from "@/lib/prepareBrowserSignIn";
import type { MagicLinkResult } from "@/lib/passwordlessAuth";

function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export default function MagicLinkForm({
  disabled,
  hasSocialProviders,
  signInWithEmail,
  cancelAuthAttempt,
  label,
  submitLabel,
  primaryAction = false,
  inputRef,
}: {
  disabled: boolean;
  hasSocialProviders: boolean;
  signInWithEmail: (email: string) => Promise<MagicLinkResult>;
  cancelAuthAttempt: () => void;
  /** Overrides the field label so a sign-up door does not read as a sign-in. */
  label?: string;
  /** Overrides the idle button label for the same reason. */
  submitLabel?: string;
  /**
   * On /login this submit is the page's ONE painted control, so it carries the
   * launch-screen marker; the nav popover mounts the same form beside a page
   * that already has a primary and passes nothing.
   */
  primaryAction?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}): React.JSX.Element {
  const desktop = useDesktopApp();
  const inputId = useId();
  const messageId = useId();
  const [status, setStatus] = useState<"idle" | "sending" | MagicLinkResult["status"]>("idle");
  const [message, setMessage] = useState("");

  const submit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (disabled || status === "sending" || status === "sent") return;
      const email = formFieldValue(event.currentTarget, "email");
      if (!looksLikeEmail(email)) {
        setStatus("error");
        setMessage("Enter a valid email address.");
        return;
      }
      trackEvent("sign_in_initiated", { provider: "email" });
      setStatus("sending");
      setMessage("");
      const result = await signInWithEmail(email);
      setStatus(result.status === "cancelled" ? "idle" : result.status);
      setMessage(result.message);
    },
    [disabled, signInWithEmail, status],
  );

  const cancel = useCallback(() => {
    cancelAuthAttempt();
    setStatus("idle");
    setMessage("");
  }, [cancelAuthAttempt]);

  // The link would sign in the computer's browser and leave this window signed out.
  if (desktop) return <Button asChild><Link href="/login">Sign in</Link></Button>;

  const submitDisabled = disabled || status === "sending" || status === "sent";
  const submitContent = (
    <>
      <Mail size={16} aria-hidden="true" />
      {status === "sending" ? "Sending…" : status === "sent" ? "Link sent" : submitLabel ?? "Email me a link"}
    </>
  );

  return (
    <form className="authMagicLink" onSubmit={submit} noValidate>
      <label className="authMagicLinkLabel" htmlFor={inputId}>
        {label ?? (hasSocialProviders ? "Or continue with email" : "Continue with email")}
      </label>
      <div className="authMagicLinkRow">
        <input
          id={inputId}
          ref={inputRef}
          className="authMagicLinkInput"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="you@example.com"
          disabled={disabled || status === "sending" || status === "sent"}
          aria-invalid={status === "error"}
          aria-describedby={message ? messageId : undefined}
          onPointerDown={prepareBrowserSignIn}
          onKeyDown={prepareBrowserSignInFromKey}
          onChange={() => {
            if (status === "error" || status === "rate_limited") {
              setStatus("idle");
              setMessage("");
            }
          }}
        />
        {primaryAction ? (
          <Button type="submit" size="large" shape="pill" className="authMagicLinkButton" data-primary-action="" disabled={submitDisabled}>
            {submitContent}
          </Button>
        ) : (
          <button type="submit" className="authSignIn authMagicLinkButton" disabled={submitDisabled}>
            {submitContent}
          </button>
        )}
        {status === "sent" ? (
          <button
            type="button"
            className="authMagicLinkCancel"
            onClick={(event) => { event.currentTarget.form?.reset(); cancel(); }}
          >
            Cancel sign-in
          </button>
        ) : null}
      </div>
      {message ? (
        <p
          id={messageId}
          className={status === "sent" ? "authMagicLinkSuccess" : "authError"}
          role={status === "sent" ? "status" : "alert"}
          aria-live="polite"
        >
          {message}
        </p>
      ) : null}
    </form>
  );
}
