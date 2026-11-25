"use client";

import AccountErrorNotice from "@/components/auth/AccountErrorNotice";
import type { Route } from "next";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from "react";
import { LogIn } from "lucide-react";

import AccountDeviceControls from "@/components/auth/AccountDeviceControls";
import type { PublicProfileCard } from "@/components/auth/publicProfileCard";
import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";
import { useAuth, type SignOutScope } from "@/components/auth/AuthProvider";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { hasSocialAuthProviders, type AuthStartResult } from "@/lib/authProviderAvailability";
import { useDeviceAccounts } from "@/components/auth/useDeviceAccounts";
import MagicLinkForm from "@/components/auth/MagicLinkForm";
import HandlePasswordSignIn from "@/components/auth/HandlePasswordSignIn";
import PhoneSignIn from "@/components/auth/PhoneSignIn";
import type { MagicLinkResult } from "@/lib/passwordlessAuth";
import SocialSignInButtons from "@/components/auth/SocialSignInButtons";
import Kicker from "@/components/ui/kicker";
import Screen from "@/components/ui/screen";
import { moveTablistFocus } from "@/components/ui/tabs";
import { markPubmaxTiming } from "@/lib/performanceMarks";
import { BRAND_NAME } from "@/lib/brandNaming";
import { isClerkProductSessionAvailable } from "@/lib/clerkAvailability";
import { trackEvent } from "@/lib/analytics";
import {
  ARRIVAL_FROM_PARAM,
  ARRIVAL_INTENT_PARAM,
  LOGIN_ADD_ACCOUNT_PARAM,
  rememberChosenIntent,
  type ArrivalIntent,
} from "@/lib/arrivalWelcome";
import type { DeviceAccountRecord } from "@/lib/deviceAccountSessions";
import type { DeviceAccountSwitchOutcome } from "@/lib/deviceAccountSwitch";
import { HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";
import { addLinkAwareDestination } from "@/lib/addLink";
import {
  loginPageGate,
  loginPageHasSessionHint,
  loginPageHeadCopy,
} from "@/lib/loginPageFraming";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { authAvatarInitials } from "@/lib/authAvatarInitials";
import { displayHandle } from "@/lib/handleDisplay";

import "./loginPage.css";

/**
 * The two doors. They share the link machinery and differ in the three things a
 * person actually notices: what the page says, what the email is for, and where
 * they end up. A returning drinker goes back to the page they came from; a new
 * one goes to the surface that finishes their account.
 *
 * The legal lead-in is the fourth thing, and it lives here for the same reason
 * the other three do: it was a single hardcoded sentence, so the door that
 * CREATES an account told the reader they were agreeing to the terms "by
 * signing in", which is not the thing they were about to do.
 */
const DOORS: Record<
  ArrivalIntent,
  {
    tab: string;
    title: string;
    lead: string;
    emailLabel: string;
    emailCta: string;
    legalLead: string;
  }
> = {
  signin: {
    tab: "Sign in",
    title: "Welcome back",
    lead: "Your prices, plans and nights are on your account. Pick up where you left off.",
    emailLabel: "Sign in with your email",
    emailCta: "Email me a sign-in link",
    legalLead: "By signing in you agree to the",
  },
  signup: {
    tab: "New here",
    title: "Make an account",
    lead: "Log a pint price, plan a crawl, keep your nights. Takes a handle and a minute.",
    emailLabel: "Create your account with email",
    emailCta: "Email me a sign-up link",
    legalLead: "By creating an account you agree to the",
  },
};

/**
 * What the signed-in card calls this person: the name on their public profile,
 * then the one their identity provider gave, then the handle they claimed. The
 * email is a last resort and never the card's name; it is printed once, under
 * the name, as account plumbing.
 */
function displayName(
  user: {
    email?: string | null;
    user_metadata?: Record<string, unknown> | null;
  },
  card: PublicProfileCard | null,
  handle: string | null,
): string {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  return (
    card?.displayName ||
    (typeof meta.full_name === "string" && meta.full_name) ||
    (typeof meta.name === "string" && meta.name) ||
    (handle ? displayHandle(handle) : "") ||
    user.email ||
    "Signed in"
  );
}

/**
 * The already-signed-in state: who you are here, and three ways onward.
 *
 * This is the account home on a PHONE, because the nav account card is hidden
 * below 640px, so it carries the same device controls that card does: switch to
 * another account signed in here, add one, and leave at either scope.
 */
function SignedInCard({
  user,
  handle,
  busy,
  onSignOut,
  activeUserId,
  deviceAccounts,
  onSwitchAccount,
  addAccountHref,
}: {
  user: {
    email?: string | null;
    user_metadata?: Record<string, unknown> | null;
  };
  handle: string | null;
  busy: boolean;
  onSignOut: (scope: SignOutScope) => void;
  activeUserId: string | null;
  deviceAccounts: readonly DeviceAccountRecord[];
  onSwitchAccount: (userId: string) => Promise<DeviceAccountSwitchOutcome>;
  addAccountHref: Route;
}): React.JSX.Element {
  const card = usePublicProfileCard(handle);
  const avatar = card?.avatarUrl;
  const name = displayName(user, card, handle);
  // The handle is how people find them, so it sits under a name that is not it.
  const handleLine = handle && name !== displayHandle(handle) ? displayHandle(handle) : null;
  const emailLine = user.email && name !== user.email ? user.email : null;
  return (
    <section className="loginPageSignedIn" aria-label="Signed-in account">
      <div className="loginPageIdentity">
        <HandleAvatar
          key={`${activeUserId ?? ""}:${handle ?? ""}`}
          handle={handle ?? ""}
          avatarUrl={avatar}
          displayName={name}
          initials={authAvatarInitials(name)}
          className="authAvatarFallback loginPageAvatar"
          imageClassName="authAvatar loginPageAvatar"
          size={48}
        />
        <div className="loginPageIdentityText">
          <p className="loginPageWho">{name}</p>
          {handleLine ? <p className="loginPageHandle">{handleLine}</p> : null}
          {emailLine ? <p className="loginPageEmail">{emailLine}</p> : null}
        </div>
      </div>
      {/* The map and the profile are the head's primary and secondary; the
          card keeps the device controls the nav card would carry. */}
      <div className="loginPageActions">
        <AccountDeviceControls
          handle={handle}
          activeUserId={activeUserId}
          deviceAccounts={deviceAccounts}
          onSwitchAccount={onSwitchAccount}
          addAccountHref={addAccountHref}
          onSignOut={onSignOut}
          signOutDisabled={busy}
          signOutClassName="authSignOut loginPageSignOut"
        />
      </div>
    </section>
  );
}

/**
 * The device held a session whose durable resume cookie has expired. The one
 * tap that re-sends the link to the saved address is the head's primary, so
 * this card carries the sentence and the outcome line alone.
 */
function WelcomeBackCard({
  maskedEmail,
  status,
  message,
}: {
  maskedEmail: string | null;
  status: "idle" | "sending" | MagicLinkResult["status"];
  message: string;
}): React.JSX.Element {
  return (
    <section className="loginPageWelcomeBack" aria-label="Continue signed in">
      <p className="loginPageWelcomeBackLead">
        Your session on this device ended.
        {maskedEmail
          ? ` Continue as ${maskedEmail}.`
          : " Continue with your saved sign-in."}
      </p>
      {message ? (
        <p
          className={
            status === "sent" ? "authMagicLinkSuccess" : "authError loginPageError"
          }
          role={status === "sent" ? "status" : "alert"}
          aria-live="polite"
        >
          {message}
        </p>
      ) : null}
    </section>
  );
}

/**
 * What stands where the sign-in card will be while the live session answers.
 * It says nothing about the person, because nothing is known yet: no sentence
 * about checking, no spinner text, just the shape the card is about to take.
 *
 * TWO rules hold the spoken half up, and they pull against each other.
 * `aria-busy` tells assistive technology to withhold updates from everything it
 * wraps, and busy never clears here - the whole subtree unmounts the moment the
 * session answers - so the live region may NOT sit inside it. It is a sibling
 * of the busy shape rather than a child of it. And the line is empty on the
 * first paint and fills after mount, because a live region announces a CHANGE:
 * text already there when the region appeared is never spoken.
 */
function SignInSkeleton(): React.JSX.Element {
  const announcement = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    const node = announcement.current;
    if (node) node.textContent = "Loading";
  }, []);

  return (
    <>
      <p ref={announcement} className="loginPageSrOnly" role="status" />
      <div className="loginPageSkeleton" aria-busy="true">
        <div className="loginPageSkeletonDoors" aria-hidden="true">
          <span className="loginPageSkeletonPill" />
          <span className="loginPageSkeletonPill" />
        </div>
        <div className="loginPageSkeletonOptions" aria-hidden="true">
          <span className="loginPageSkeletonField" />
          <span className="loginPageSkeletonButton" />
          <span className="loginPageSkeletonBar" />
          <span className="loginPageSkeletonBar" />
        </div>
      </div>
    </>
  );
}

/**
 * What the page says, which is the first thing a door differs in.
 *
 * With a primary it is the launch head (docs/design/LAUNCH_SCREENS.md): the
 * Screen primitive paints the ONE filled control. The kicker stays the brand,
 * because words painted beside the wordmark name the BRAND
 * (__tests__/brandNaming.test.ts renders this head on its own).
 */
export function PageHead({
  title,
  lead,
  primary,
  secondary,
}: {
  title: string;
  lead: string;
  primary?: ReactElement;
  secondary?: ReactElement;
}): React.JSX.Element {
  if (primary) {
    return (
      <Screen
        as="div"
        className="loginPageHead"
        kicker={BRAND_NAME}
        title={title}
        titleId="login-title"
        lede={lead}
        primary={primary}
        secondary={secondary}
      />
    );
  }
  return (
    <header className="loginPageHead">
      <Kicker>{BRAND_NAME}</Kicker>
      <h1 className="loginPageTitle">{title}</h1>
      <p className="loginPageLead">{lead}</p>
    </header>
  );
}

function readBrowserSessionHint(): boolean {
  try {
    return loginPageHasSessionHint({
      storageKeys: Object.keys(window.localStorage),
    });
  } catch {
    return false;
  }
}

function subscribeLoginSessionHint(): () => void {
  return () => {};
}

/**
 * The server hint is the resume cookie or a provider callback landing.
 * localStorage is the browser's own copy of the session, but it is read only
 * on a client-side mount: a hydrating mount keeps the server's answer, so an
 * email door already painted is never swapped for a skeleton.
 */
function useLoginSessionHint(serverHint: boolean): boolean {
  const [browserHint] = useState(() => {
    let read: boolean | undefined;
    return {
      onClient: () => (read ??= readBrowserSessionHint()),
      whileHydrating: () => (read ??= false),
    };
  });
  const storedSession = useSyncExternalStore(
    subscribeLoginSessionHint,
    browserHint.onClient,
    browserHint.whileHydrating,
  );
  return serverHint || storedSession;
}

/** The two doors as one control. Extracted so the page body stays readable. */
function DoorSwitch({
  intent,
  onChoose,
}: {
  intent: ArrivalIntent;
  onChoose: (next: ArrivalIntent) => void;
}): React.JSX.Element {
  return (
    <div
      className="loginPageDoors"
      role="tablist"
      aria-label="Sign in or create an account"
    >
      {(["signin", "signup"] as const).map((option) => (
        <button
          key={option}
          type="button"
          role="tab"
          className="loginPageDoor"
          aria-selected={intent === option}
          tabIndex={intent === option ? 0 : -1}
          data-selected={intent === option ? "" : undefined}
          onClick={() => onChoose(option)}
          onKeyDown={(event) => moveTablistFocus(event)}
        >
          {DOORS[option].tab}
        </button>
      ))}
    </div>
  );
}

function shouldShowWelcomeBack(state: {
  loading: boolean;
  showSignedIn: boolean;
  hasAuthSurface: boolean;
  returning: boolean;
}): boolean {
  return !state.loading && !state.showSignedIn && state.hasAuthSurface && state.returning;
}

function renderLoginPageHeadActions({
  showSignedIn,
  showWelcomeBack,
  resumeStatus,
  maskedEmail,
  onResume,
  onUseDifferentAccount,
}: {
  showSignedIn: boolean;
  showWelcomeBack: boolean;
  resumeStatus: "idle" | "sending" | MagicLinkResult["status"];
  maskedEmail: string | null | undefined;
  onResume: () => Promise<void>;
  onUseDifferentAccount: () => void;
}): {
  primary: ReactElement | undefined;
  secondary: ReactElement | undefined;
} {
  const resumeSettled = resumeStatus === "sending" || resumeStatus === "sent";
  const primary: ReactElement | undefined = showSignedIn ? (
    <Link href="/map">Continue to the map</Link>
  ) : showWelcomeBack ? (
    <button type="button" onClick={() => void onResume()} disabled={resumeSettled}>
      {resumeStatus === "sending"
        ? "Sending…"
        : resumeStatus === "sent"
          ? "Link sent"
          : maskedEmail
            ? `Continue as ${maskedEmail}`
            : "Email me a sign-in link"}
    </button>
  ) : undefined;
  const secondary: ReactElement | undefined = showSignedIn ? (
    <Link href="/u/you">Your profile</Link>
  ) : showWelcomeBack ? (
    <button type="button" onClick={onUseDifferentAccount}>
      Use a different account
    </button>
  ) : undefined;
  return { primary, secondary };
}

function LoginPageFooter({ legalLead }: { legalLead?: string }): React.JSX.Element {
  return (
    <footer className="loginPageFoot">
      <Link href="/map" className="loginPageQuietLink">
        <LogIn size={14} aria-hidden="true" />
        Browse without signing in
      </Link>
      {legalLead ? <p className="loginPageLegal">
        {legalLead}{" "}<Link href="/terms">terms</Link> and{" "}
        <Link href="/privacy">privacy notice</Link>.
      </p> : null}
    </footer>
  );
}

function SignInUnavailable({ signedIn }: { signedIn: boolean }): React.JSX.Element {
  return (
    <main id="main" className="loginPage">
      <div className="loginPageInner">
        <PageHead
          title="Sign-in is temporarily unavailable"
          lead={signedIn ? "Your current account is still available." : "You can still browse the map."}
          primary={signedIn
            ? <Link href="/map">Continue to the map</Link>
            : <button type="button" onClick={() => window.location.reload()}>Try again</button>}
          secondary={signedIn ? <Link href="/u/you">Your profile</Link> : undefined}
        />
        <p className="loginPageNotice" role="alert">{signedIn
          ? "You are still signed in. Sign-in is unavailable, so you cannot add another account."
          : "Your account could not be checked."}</p>
        {!signedIn ? <LoginPageFooter /> : null}
      </div>
    </main>
  );
}

/**
 * Full-page sign-in surface. Owns the email-link flow as a first-class page
 * (not only the nav popover). Phone nav Sign in routes here; desktop may still
 * use the compact popover as a fast path.
 *
 * Two named doors share that machinery. They differ in what the page says, what
 * the email is for, and where a completed sign-in lands, because a returning
 * drinker asking to sign in should never have to wonder whether the page is
 * about to make them a second account.
 */
export default function LoginPage({
  initialIntent = "signin",
  from = null,
  addAccount = false,
  sessionHint = false,
}: {
  initialIntent?: ArrivalIntent;
  from?: string | null;
  /**
   * A person who already has a session and wants a SECOND account on this
   * device (the account switcher's Add account). The live session is left alone;
   * this page simply offers its form instead of the "you are signed in" card,
   * and the new sign-in becomes the active account through the one auth event.
   */
  addAccount?: boolean;
  /**
   * True when the server saw a resume cookie or a provider callback landing.
   * A signed-in reader keeps the skeleton until the session answers; a reader
   * without a hint gets the email door in the first HTML.
   */
  sessionHint?: boolean;
} = {}): React.JSX.Element {
  const {
    user,
    loading,
    configured,
    supabaseAuthState,
    clerkIntegrationConfigured,
    socialProviders,
    socialProvidersResolved,
    signInWithGoogle,
    signInWithApple,
    signInWithMicrosoft,
    signInWithEmail,
    cancelAuthAttempt,
    signOut,
    switchAccount,
    welcomeBack,
    resumeSignIn,
    handle: accountHandle,
  } = useAuth();
  // ONE live read of the remembered-account lane on this page.
  const deviceAccounts = useDeviceAccounts();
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
  const [resumeStatus, setResumeStatus] = useState<
    "idle" | "sending" | MagicLinkResult["status"]
  >("idle");
  const [resumeMessage, setResumeMessage] = useState("");
  const [useDifferentAccount, setUseDifferentAccount] = useState(false);
  // Seeded from the URL on the server (app/login/page.tsx), so the right door
  // is open on first paint and switching is a local, instant thing.
  const [intent, setIntent] = useState<ArrivalIntent>(initialIntent);
  // The head's Send reaches the email form below it. MagicLinkForm is shared
  // with the nav popover and owns its own submit, so the head finds the field
  // through this wrapper rather than the form growing a second doorway.
  const formRegion = useRef<HTMLElement | null>(null);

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

  const door = DOORS[intent];
  /**
   * Where a completed sign-in lands. A SIGN-UP always finishes on the claim
   * surface, so an add link (/add/<handle>?auto=1) has to ride WITH it: the
   * claim surface and the onboarding sheet both hand a person back to their
   * `?returnTo=` when they are done, which is how a stranger who followed a
   * friend's share link ends up back on it with an account.
   */
  const destination = useMemo(
    () => addLinkAwareDestination(intent, from, HANDLE_CLAIM_NEXT),
    [from, intent],
  );
  /**
   * The handle+password form signs in without navigating, so it needs telling
   * where the person was going. Only an explicit `?from=` counts: a bare
   * /login sign-in keeps showing its signed-in card, as it always has.
   */
  const passwordDestination = from ? destination : null;
  const providerDestination = from ? destination : undefined;

  const chooseDoor = useCallback((next: ArrivalIntent) => {
    setIntent(next);
    const url = new URL(window.location.href);
    url.searchParams.set(ARRIVAL_INTENT_PARAM, next);
    window.history.replaceState(window.history.state, "", url.toString());
  }, []);

  /**
   * One link machinery, two intents. The door is remembered here rather than
   * encoded in the link, so the greeting on the other side can match the door
   * without putting a marketing parameter in anyone's address bar.
   */
  const sendLink = useCallback(
    async (email: string): Promise<MagicLinkResult> => {
      try {
        rememberChosenIntent(window.localStorage, intent, Date.now());
      } catch {
        // A forgotten door still signs the person in.
      }
      return signInWithEmail(email, destination);
    },
    [destination, intent, signInWithEmail],
  );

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
      const { error: signInError, navigating: leaving } = providerDestination ? await start(providerDestination) : await start();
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
  }, [providerDestination]);

  const onResume = useCallback(async () => {
    if (resumeStatus === "sending" || resumeStatus === "sent") return;
    trackEvent("sign_in_initiated", { provider: "email_resume" });
    setResumeStatus("sending");
    setResumeMessage("");
    const result = providerDestination
      ? await resumeSignIn(providerDestination)
      : await resumeSignIn();
    setResumeStatus(result.status === "cancelled" ? "idle" : result.status);
    setResumeMessage(result.message);
  }, [providerDestination, resumeSignIn, resumeStatus]);

  const onSignOut = useCallback(
    async (scope: SignOutScope) => {
      const operation = Symbol();
      operationRef.current = operation;
      setBusy("out");
      setError(null);
      try {
        await signOut(scope);
      } catch {
        if (mountedRef.current) setError("Could not sign out. Check your connection and try again.");
      } finally {
        if (mountedRef.current && operationRef.current === operation) {
          operationRef.current = null;
          setBusy(null);
        }
      }
    },
    [signOut],
  );

  /**
   * The way back to this page for a SECOND account. `from` is where the person
   * was before, and this page is never a destination, so a bare /login visit
   * comes back to the signed-in card it started from.
   */
  const addAccountHref = useMemo((): Route => {
    const params = new URLSearchParams({ [LOGIN_ADD_ACCOUNT_PARAM]: "1" });
    if (from && from.startsWith("/")) params.set(ARRIVAL_FROM_PARAM, from);
    return `/login?${params.toString()}`;
  }, [from]);

  const clerkSessionAvailable = isClerkProductSessionAvailable(
    user,
    clerkIntegrationConfigured,
  );
  const hasAuthSurface = configured || clerkSessionAvailable;
  // Adding an account is the ONE case where a live session does not get the
  // signed-in card: the person came here to bring a second account onto this
  // device, and telling them they are already in would be answering a question
  // they did not ask. The skeleton, card and form split lives in the framing
  // leaf.
  const sessionHinted = useLoginSessionHint(sessionHint);
  const returning = Boolean(welcomeBack) && !useDifferentAccount;
  const { adding, showSignedIn, headSessionKnown, showSkeleton, showForm } =
    loginPageGate({
      sessionKnown: !loading,
      signedIn: Boolean(user),
      addAccount,
      sessionHinted,
      hasAuthSurface,
      returning,
    });
  const markedFormReady = useRef(false);
  useEffect(() => {
    if (showForm && configured && supabaseAuthState !== "unavailable" && !markedFormReady.current) {
      markedFormReady.current = true;
      markPubmaxTiming("pubmax:auth-form-ready");
    }
  }, [configured, showForm, supabaseAuthState]);

  const head = loginPageHeadCopy({
    sessionKnown: headSessionKnown,
    adding,
    signedIn: Boolean(user),
    returning,
    intent,
    door,
  });
  const showWelcomeBack = shouldShowWelcomeBack({
    loading,
    showSignedIn,
    hasAuthSurface,
    returning,
  });


  // ONE painted control for the page. A signed-in reader gets the map door and
  // a returning one the resume tap; while the FORM is on screen the head paints
  // nothing, because the form's own submit beside the field is the primary
  // (captain's ruling, 7 Sep 2026: a head door above the field and the form's
  // submit under it were two doors for one action). A reader with no session
  // hint paints that form immediately. A hint keeps the skeleton where the
  // card will be, and no door is painted until the session answers.
  const { primary: headPrimary, secondary: headSecondary } = renderLoginPageHeadActions({
    showSignedIn: showSignedIn && !loading,
    showWelcomeBack,
    resumeStatus,
    maskedEmail: welcomeBack?.maskedEmail,
    onResume,
    onUseDifferentAccount: () => setUseDifferentAccount(true),
  });

  if (configured && !loading && supabaseAuthState === "unavailable" && (!user || adding)) {
    return <SignInUnavailable signedIn={Boolean(user)} />;
  }

  return (
    <main id="main" className="loginPage">
      <div className="loginPageInner">
        <PageHead
          title={head.title}
          lead={head.lead}
          primary={headPrimary}
          secondary={headSecondary}
        />

        {!hasAuthSurface && !loading ? (
          <p className="loginPageNotice" role="status">
            Sign-in is not configured on this build. You can still browse the
            map.
          </p>
        ) : null}

        {showSkeleton ? <SignInSkeleton /> : null}

        {!loading && showSignedIn && user ? (
          <SignedInCard
            user={user}
            handle={accountHandle ?? null}
            busy={busy !== null}
            onSignOut={(scope) => void onSignOut(scope)}
            activeUserId={user.id ?? null}
            deviceAccounts={deviceAccounts}
            onSwitchAccount={switchAccount}
            addAccountHref={addAccountHref}
          />
        ) : null}

        <AccountErrorNotice className="loginPageNotice" error={showSignedIn ? error : null} />

        {showWelcomeBack && welcomeBack ? (
          <WelcomeBackCard
            maskedEmail={welcomeBack.maskedEmail}
            status={resumeStatus}
            message={resumeMessage}
          />
        ) : null}

        {showForm ? (
          <section ref={formRegion} className="loginPageForm" aria-label="Sign-in options">
            <DoorSwitch intent={intent} onChoose={chooseDoor} />
            <div className="authOptions">
              {configured ? (
                <>
                  <MagicLinkForm
                    key={intent}
                    disabled={busy !== null}
                    hasSocialProviders={hasSocialAuthProviders(socialProviders)}
                    signInWithEmail={sendLink}
                    cancelAuthAttempt={cancelAuthAttempt}
                    label={door.emailLabel}
                    submitLabel={door.emailCta}
                    primaryAction
                  />
                  {/* A text code makes the account on first use, so the
                      phone door serves both intents, like the email one. */}
                  <PhoneSignIn
                    disabled={busy !== null}
                    redirectTo={passwordDestination}
                  />
                  {intent === "signin" ? (
                    <HandlePasswordSignIn
                      disabled={busy !== null}
                      redirectTo={passwordDestination}
                    />
                  ) : null}
                </>
              ) : null}
              {/* Below the email door, so providers arriving after the read
                  (or never arriving) cannot move the field the reader is in. */}
              {!socialProvidersResolved ? (
                <div className="authProviders" aria-hidden="true">
                  <span className="authSignIn loginPageSkeletonProvider">
                    <span className="authProviderMark" />
                  </span>
                  <span className="authSignIn loginPageSkeletonProvider">
                    <span className="authProviderMark" />
                  </span>
                </div>
              ) : configured || clerkSessionAvailable ? (
                <SocialSignInButtons
                  availability={socialProviders}
                  disabled={busy !== null}
                  onGoogle={() => onProviderSignIn("google", signInWithGoogle)}
                  onApple={() => onProviderSignIn("apple", signInWithApple)}
                  onMicrosoft={() => onProviderSignIn("microsoft", signInWithMicrosoft)}
                  fullLabels
                />
              ) : null}
            </div>
            {error ? (
              <p className="authError loginPageError" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        ) : null}

        <LoginPageFooter legalLead={door.legalLead} />
      </div>
    </main>
  );
}
