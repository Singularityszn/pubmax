"use client";

import dynamic from "next/dynamic";
import type { Route } from "next";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SocialSignInButtons from "@/components/auth/SocialSignInButtons";
import { usePlanActionAccount, usePlanActionRecovery } from "@/components/plan/usePlanActionAccount";
import PlanSignInShown from "./PlanSignInShown";
import { trackEvent } from "@/lib/analytics";
import { NO_SOCIAL_AUTH_PROVIDERS } from "@/lib/authProviderAvailability";
import { PLAN_ACTION_RETURN_PARAM, consumePlanActionReturn, openPlanSignIn, planActionDefersHandleClaim, preparePlanActionReturn } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

import "./planActionSignIn.css";

const PlanTuneSheet = dynamic(() => import("@/components/plan/PlanTuneSheet"), { ssr: false });

/** The return address of a sign-in that started at "Invite mates", so it comes back to that sheet and sends nothing. */
export const INVITE_MATES_RETURN_PARAM = "mates";

export function usePlanActionSignIn(
  action: "save" | "send",
  onBlocked: (message: string) => void,
  allowRecovery = false,
  /** Set when the account is for inviting mates to this night. */
  inviting: { title: string; detail: string } | null = null,
) {
  const invitingMates = inviting !== null;
  const { socialProviders = NO_SOCIAL_AUTH_PROVIDERS, socialProvidersResolved, signInWithApple, signInWithGoogle, cancelAuthAttempt } = useAuth();
  const { signedOut } = useViewerSession();
  const recoveringOwner = usePlanActionRecovery();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const starting = useRef(false);
  const operation = useRef(0);

  const resetProvider = useCallback(() => {
    operation.current += 1;
    starting.current = false;
    setBusy(false);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) resetProvider();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [open, resetProvider]);

  const signInReturn = useCallback(() => {
    const url = new URL(location.href);
    url.hash = action === "send" ? "share" : "";
    if (invitingMates) url.searchParams.set(INVITE_MATES_RETURN_PARAM, "1");
    return preparePlanActionReturn(safeLocalStorage(), safeSessionStorage(), url);
  }, [action, invitingMates]);
  const reportFailure = useCallback(() => {
    if (action === "save") trackEvent("plan_step", { step: "sign_in_failed" });
  }, [action]);
  const openLogin = useCallback(() => {
    const next = signInReturn();
    if (next) openPlanSignIn(`/login?from=${encodeURIComponent(next)}`);
    else {
      reportFailure();
      onBlocked("Your browser could not keep this Plan for sign-in.");
    }
  }, [onBlocked, reportFailure, signInReturn]);
  const prompt = useCallback(() => {
    if (socialProviders.apple || socialProviders.google || socialProvidersResolved === false) {
      setError("");
      setOpen(true);
    } else {
      openLogin();
    }
  }, [openLogin, socialProviders, socialProvidersResolved]);
  const requireAccount = usePlanActionAccount(onBlocked, prompt, allowRecovery);

  const start = async (provider: "apple" | "google") => {
    if (starting.current) return;
    const next = signInReturn();
    if (!next) {
      reportFailure();
      setError("Your browser could not keep this Plan for sign-in.");
      return;
    }
    const attempt = ++operation.current;
    starting.current = true;
    setError("");
    setBusy(true);
    trackEvent("sign_in_initiated", { provider });
    let navigating = false;
    try {
      const result = await (provider === "apple" ? signInWithApple : signInWithGoogle)(next);
      navigating = result.navigating === true;
      if (operation.current !== attempt || navigating) return;
      if (result.error) reportFailure();
      setError(result.error ?? "");
    } catch {
      if (operation.current !== attempt) return;
      reportFailure();
      setError("Could not start sign-in. Try again.");
    } finally {
      if (operation.current === attempt && !navigating) resetProvider();
    }
  };

  function close() {
    if (action === "save") trackEvent("plan_step", { step: "sign_in_closed" });
    cancelAuthAttempt({ keepEmailLink: true });
    resetProvider();
    setOpen(false);
  }

  const dialog = open && (signedOut || allowRecovery || recoveringOwner) ? (
    <PlanTuneSheet open title={inviting ? "Invite your mates" : action === "save" ? "Sign in to save" : "Sign in to send"} onClose={close}>
      <PlanSignInShown />
      {inviting ? <p className="planSignIn__night"><strong>{inviting.title}</strong><span>{inviting.detail}</span></p> : null}
      <p className="planSignIn__why">Your free account keeps the plan and shows you who&rsquo;s coming.</p>
      <div className="authOptions">
        <SocialSignInButtons
          availability={{ google: socialProviders.google, apple: socialProviders.apple, microsoft: false }}
          disabled={busy}
          onGoogle={() => start("google")}
          onApple={() => start("apple")}
          onMicrosoft={openLogin}
          fullLabels
          appleFirst
        />
        <button type="button" className="authSignIn" disabled={busy} onClick={openLogin}>More sign-in options</button>
        {error ? <p role="alert" className="authError">{error}</p> : null}
        <button type="button" className="planSignIn__later" onClick={close}>{action === "save" ? "Back to your draft" : "Keep planning"}</button>
      </div>
    </PlanTuneSheet>
  ) : null;
  return { requireAccount, dialog };
}

function PlanActionReturn({ userId, onReturn }: { userId: string; onReturn: () => void }) {
  const path = usePathname();
  const id = useSearchParams()?.get(PLAN_ACTION_RETURN_PARAM);
  const resume = useEffectEvent(onReturn);
  useEffect(() => {
    if (!path || !id || !consumePlanActionReturn(safeSessionStorage(), userId, path, id)) return;
    const url = new URL(location.href);
    url.searchParams.delete(PLAN_ACTION_RETURN_PARAM);
    window.history.replaceState(window.history.state, "", url);
    resume();
  }, [id, path, userId]);
  return null;
}

function PlanActionElsewhere() {
  const path = usePathname();
  const id = useSearchParams()?.get(PLAN_ACTION_RETURN_PARAM);
  if (!path || !id) return null;
  return (
    <p role="status">
      You&apos;re signed in. <Link<string> href={path as Route} prefetch={false}>Go back to your plan</Link>
    </p>
  );
}

export function ResumePlanAction({ ready, planHere = false, onReturn }: { ready: boolean; planHere?: boolean; onReturn: () => void }) {
  const { user } = useAuth();
  if (!user) return null;
  if (!planActionDefersHandleClaim(safeSessionStorage(), user.id)) {
    return planHere ? null : <Suspense fallback={null}><PlanActionElsewhere /></Suspense>;
  }
  if (!ready) return null;
  return <Suspense fallback={null}><PlanActionReturn userId={user.id} onReturn={onReturn} /></Suspense>;
}
