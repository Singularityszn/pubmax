"use client";

import type { Route } from "next";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useAskedPubName } from "@/components/auth/LoginPageFraming";
import MagicLinkForm from "@/components/auth/MagicLinkForm";
import SignInAskShown from "@/components/auth/SignInAskShown";
import SignInScene from "@/components/auth/SignInScene";
import SocialSignInButtons from "@/components/auth/SocialSignInButtons";
import { safePintDropDoorReturnTo } from "@/lib/accountClaimReturnTo";
import { isNativeApp } from "@/lib/nativePlatform";
import { PINT_DROP_SIGN_IN_RETURN_PARAM } from "@/lib/pintDropSignInKeys";
import { addLinkAwareDestination } from "@/lib/addLink";
import { trackEvent } from "@/lib/analytics";
import {
  ARRIVAL_FROM_PARAM,
  ARRIVAL_INTENT_PARAM,
  LOGIN_ADD_ACCOUNT_PARAM,
  parseAddAccount,
  parseArrivalIntent,
  rememberChosenIntent,
} from "@/lib/arrivalWelcome";
import { hasSocialAuthProviders, type AuthStartResult } from "@/lib/authProviderAvailability";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { HANDLE_CLAIM_NEXT, safeAuthNext } from "@/lib/authRedirect";
import type { MagicLinkResult } from "@/lib/passwordlessAuth";
import { cancelPubVisit, safePubVisitReturnTo } from "@/lib/pubVisitReturn";
import { safeLocalStorage } from "@/lib/safeStorage";
import { signInReason } from "@/lib/signInReason";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import "./signInSheet.css";

type Provider = "google" | "apple" | "microsoft";

function focusEmail(input: HTMLInputElement | null) {
  input?.focus();
}

/**
 * Sign-in over the current screen. A link to /login inside the app opens this
 * sheet (app/@modal/(.)login). A fresh load of /login, a signed-in reader and
 * Add account still get the full sign-in page. The slot keeps its last page
 * through later navigations, so the sheet shows only while the address is /login.
 */
export default function SignInSheet() {
  return usePathname() === "/login" ? <SignInSheetDialog /> : null;
}

function SignInSheetDialog() {
  const router = useRouter();
  const params = useSearchParams();
  const from = params.get(ARRIVAL_FROM_PARAM);
  const intent = parseArrivalIntent(params.get(ARRIVAL_INTENT_PARAM));
  const addAccount = parseAddAccount(params.get(LOGIN_ADD_ACCOUNT_PARAM));
  const {
    user,
    loading,
    configured,
    socialProviders,
    socialProvidersResolved,
    signInWithGoogle,
    signInWithApple,
    signInWithMicrosoft,
    signInWithEmail,
    cancelAuthAttempt,
  } = useAuth();
  const reason = signInReason(from, useAskedPubName(from));
  const sheetRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState<Provider | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [useEmail, setUseEmail] = useState(false);
  const operationRef = useRef<symbol | null>(null);
  const linkSent = useRef(false);
  const emailedReturn = useRef<string | null>(null);
  const close = useCallback(() => {
    // An emailed link still finishes the save after the sheet closes. Without one, Not now drops it.
    if (!linkSent.current) cancelPubVisit(safeLocalStorage(), from);
    router.back();
  }, [from, router]);

  // The full page owns a session that was live on arrival and a second
  // account. A sign-in that lands while the sheet is open goes back to `from`.
  const signedIn = !loading && Boolean(user);
  const [arrivedSignedIn, setArrivedSignedIn] = useState<boolean | null>(loading ? null : signedIn);
  if (!loading && arrivedSignedIn === null) setArrivedSignedIn(signedIn);
  const fullPage = addAccount || (signedIn && arrivedSignedIn !== false);
  useEffect(() => {
    if (fullPage) window.location.replace(window.location.href);
    // A web email link can finish in a new tab. Only that tab should redeem
    // the one-use draft or save when the session reaches both tabs.
    else if (signedIn && from && emailedReturn.current === from) router.back();
    else if (signedIn) router.replace<string>(safeAuthNext(from, window.location.origin) as Route);
  }, [from, fullPage, router, signedIn]);

  useFocusTrap(!fullPage, sheetRef);
  // Capture, so the map's own Escape under the sheet does not also step back.
  useDismissOnEscape(!fullPage, close, sheetRef, true);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const sheet = sheetRef.current;
      if (sheet && !sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true });
    });
    // A back-forward restore after leaving for a provider frees the buttons.
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      operationRef.current = null;
      cancelAuthAttempt({ keepEmailLink: true });
      setBusy(null);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [cancelAuthAttempt]);

  // As on the full page: a sign-up finishes on the handle claim, and a bare
  // sign-in keeps the provider's own default.
  const destination = useMemo(() => addLinkAwareDestination(intent, from, HANDLE_CLAIM_NEXT), [from, intent]);
  const providerDestination = from ? destination : undefined;

  const sendLink = useCallback(async (email: string): Promise<MagicLinkResult> => {
    try {
      rememberChosenIntent(window.localStorage, intent, Date.now());
    } catch {
      // A forgotten door still signs the person in.
    }
    const result = await signInWithEmail(email, destination);
    const drop = safePintDropDoorReturnTo(from);
    linkSent.current = result.status === "sent";
    if (linkSent.current && !isNativeApp() && (safePubVisitReturnTo(from) || (drop &&
        new URL(drop, window.location.origin).searchParams.has(PINT_DROP_SIGN_IN_RETURN_PARAM)))) {
      emailedReturn.current = from;
    }
    return result;
  }, [destination, from, intent, signInWithEmail]);

  const startProvider = useCallback(async (
    provider: Provider,
    start: (next?: string) => Promise<AuthStartResult>,
  ) => {
    linkSent.current = false;
    emailedReturn.current = null;
    const operation = Symbol();
    const accountSignal = readProviderAccountSignal();
    operationRef.current = operation;
    const owns = () => operationRef.current === operation;
    trackEvent("sign_in_initiated", { provider });
    setBusy(provider);
    setError(null);
    let navigating = false;
    try {
      const result = providerDestination ? await start(providerDestination) : await start();
      navigating = result.navigating === true && !result.error;
      if (owns() && !accountSignal.aborted && result.error) setError(result.error);
    } catch {
      if (owns() && !accountSignal.aborted) setError("Sign-in could not be started. Try again.");
    } finally {
      if (owns() && !navigating) {
        operationRef.current = null;
        setBusy(null);
      }
    }
  }, [providerDestination]);

  if (fullPage || signedIn) return null;

  const hasProviders = socialProvidersResolved && hasSocialAuthProviders(socialProviders);
  const showEmail = configured && (useEmail || (socialProvidersResolved && !hasProviders));

  return (
    // A tap on the page behind the sheet closes it.
    <div className="signInSheetLayer" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section
        ref={sheetRef}
        className="signInSheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-sign-in-sheet=""
      >
        {configured && !loading ? <SignInAskShown ask={reason.ask} /> : null}
        <button type="button" className="signInSheetClose" aria-label="Close" onClick={close}>
          <X size={20} aria-hidden="true" />
        </button>
        <div className="signInSheetLead">
          <SignInScene />
          <h2 id={titleId}>{reason.title}</h2>
          <p>{reason.lead}</p>
        </div>
        <div className="signInSheetActions authOptions">
          {!configured && !hasProviders && !loading ? (
            <p className="signInSheetNotice" role="status">
              Sign-in is not set up on this build. You can still browse the map.
            </p>
          ) : null}
          {showEmail ? (
            <MagicLinkForm
              disabled={busy !== null}
              hasSocialProviders={hasProviders}
              signInWithEmail={sendLink}
              cancelAuthAttempt={() => {
                linkSent.current = false;
                emailedReturn.current = null;
                cancelAuthAttempt();
              }}
              label={useEmail ? "Your email" : undefined}
              inputRef={useEmail ? focusEmail : undefined}
              primaryAction
            />
          ) : (
            <SocialSignInButtons
              availability={socialProviders}
              disabled={busy !== null}
              onGoogle={() => startProvider("google", signInWithGoogle)}
              onApple={() => startProvider("apple", signInWithApple)}
              onMicrosoft={() => startProvider("microsoft", signInWithMicrosoft)}
              fullLabels
              appleFirst
            />
          )}
          {error ? <p className="authError" role="alert">{error}</p> : null}
          {configured && !showEmail ? (
            <button
              type="button"
              className="signInSheetQuiet"
              disabled={busy !== null}
              onClick={() => {
                setError(null);
                setUseEmail(true);
              }}
            >
              {hasProviders ? "Use email instead" : "Use email"}
            </button>
          ) : null}
          <p className="signInSheetBoth">Sign in or create a free account.</p>
          <button type="button" className="signInSheetQuiet" onClick={close}>Not now</button>
        </div>
        <p className="signInSheetLegal">
          {/* A full document load, so the link reaches the page, not this sheet. */}
          <a href={`/login?${params.toString()}`}>More ways to sign in</a>
          {" · "}
          <Link prefetch={false} href="/terms">Terms</Link>
          {" · "}
          <Link prefetch={false} href="/privacy">Privacy</Link>
        </p>
      </section>
    </div>
  );
}
