"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import MapDoorLink from "@/components/nav/MapDoorLink";
import SiteNav from "@/components/nav/SiteNav";
import Screen from "@/components/ui/screen";
import SocialSignInGate from "@/components/social/SocialSignInGate";
import { safeSocialReturnTo, socialHandleClaimHref } from "@/lib/accountClaimReturnTo";
import { browserResumePersistence } from "@/lib/authResumePersistence";
import { hasStoredBrowserSession } from "@/lib/authClient";
import { readConnection, shouldPrefetch } from "@/lib/prefetchVenue";
import { safeLocalStorage } from "@/lib/safeStorage";
import { sendsSocialPage, type SocialAccountState } from "@/lib/socialAccountState";

const SURFACES = {
  social: { name: "Social", nav: "social" },
  tonight: { name: "Vibes", nav: "tonight" },
  today: { name: "Today", nav: "today" },
} as const;

const RELOADED_AT_KEY = "pubmax:account-gate-reloaded-at";
const RELOAD_GUARD_MS = 15_000;

function storage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    return window[kind];
  } catch {
    return null;
  }
}

/** One reload per guard window, so a cookie the server never sees cannot loop. */
function reloadOnce(): boolean {
  try {
    const tab = storage("sessionStorage");
    if (!tab) throw new Error("Storage unavailable");
    if (Date.now() - Number(tab.getItem(RELOADED_AT_KEY)) < RELOAD_GUARD_MS) return false;
    tab.setItem(RELOADED_AT_KEY, String(Date.now()));
  } catch {
    try {
      const state = window.history.state;
      if (Date.now() - Number(state?.[RELOADED_AT_KEY]) < RELOAD_GUARD_MS) return false;
      window.history.replaceState({ ...state, [RELOADED_AT_KEY]: Date.now() }, "");
    } catch {
      return false;
    }
  }
  window.location.reload();
  return true;
}

/**
 * Switching accounts does not reload the page, so a suspended answer holds
 * only for the account the browser first showed. Another account reads as one
 * the server has not seen yet.
 */
function useAnswerForThisAccount(server: SocialAccountState | undefined, userId: string | null) {
  const [suspendedUser, setSuspendedUser] = useState<string | null>(null);
  if (server !== "suspended" || !userId) return server;
  if (suspendedUser === null) setSuspendedUser(userId);
  return suspendedUser === null || suspendedUser === userId ? server : "signed_out";
}

function pageWasSent(server: SocialAccountState | undefined, clientShell: boolean): boolean {
  return server === undefined || sendsSocialPage(server) || (clientShell && (server === "signed_out" || server === "needs_handle"));
}

function needsServerRefresh(ready: boolean, pageSent: boolean, server: SocialAccountState | undefined): boolean {
  return ready && !pageSent && (server === "signed_out" || server === "needs_handle" || server === "unavailable");
}

/**
 * `server` is the server's answer, and it paints first. Without one, the page
 * waits for the browser. The browser's own answer wins once it has one,
 * because the router cache can hold a page from before a sign-in or a
 * sign-out. When the server sent no page to an account that can have it, the
 * new session is persisted to its cookie and the page is loaded again. When
 * the server could not read the account at all, the page is loaded again once.
 */
export default function SocialAccountGate({
  children,
  returnTo,
  surface = "social",
  server: sentAnswer,
  clientShell = false,
  warmFeed = false,
}: {
  children?: ReactNode;
  returnTo: string;
  surface?: keyof typeof SURFACES;
  server?: SocialAccountState;
  clientShell?: boolean;
  warmFeed?: boolean;
}) {
  const { name, nav } = SURFACES[surface];
  const { signedOut, signedIn } = useViewerSession();
  const { session, handle, identityResolved, identityUnavailable, retryIdentity } = useAuth();
  const server = useAnswerForThisAccount(sentAnswer, session?.user.id ?? null);
  const ready = signedIn && identityResolved && Boolean(handle);
  const pageSent = pageWasSent(server, clientShell);
  const staleServer = needsServerRefresh(ready, pageSent, server);
  const [stuck, setStuck] = useState(false);

  // A stored session can prepare code while the gate checks the account.
  // Only the mounted feed may start its reads.
  useEffect(() => {
    if (!warmFeed || document.hidden || !navigator.onLine || !shouldPrefetch(readConnection(navigator))) return;
    if (hasStoredBrowserSession(safeLocalStorage())) void import("@/app/social/SocialPageClient").catch(() => {});
  }, [warmFeed]);

  useEffect(() => {
    if (server !== "ready") return;
    try {
      storage("sessionStorage")?.removeItem(RELOADED_AT_KEY);
    } catch {}
    try {
      const state = window.history.state;
      if (state?.[RELOADED_AT_KEY]) {
        const rest = { ...state };
        delete rest[RELOADED_AT_KEY];
        window.history.replaceState(rest, "");
      }
    } catch {}
  }, [server]);

  useEffect(() => {
    if (!staleServer || !session) return;
    let live = true;
    // The cookie was read. Only the server's own read failed.
    const cookie = server === "unavailable"
      ? Promise.resolve(true)
      : browserResumePersistence.persist(session, storage("localStorage"));
    void cookie.then((stored) => {
      if (live && (!stored || !reloadOnce())) setStuck(true);
    });
    return () => {
      live = false;
    };
  }, [staleServer, session, server]);

  let screen: SocialAccountState | "checking" =
    server === undefined ? "checking" : sendsSocialPage(server) ? "ready" : server;
  if (signedOut) screen = "signed_out";
  else if (server === "suspended") screen = "suspended";
  else if (signedIn && identityUnavailable) screen = "unavailable";
  else if (signedIn && identityResolved && !handle) screen = "needs_handle";
  else if (ready) screen = pageSent ? "ready" : staleServer && !stuck ? "checking" : "unavailable";
  else if (screen === "checking" || (signedIn && server === "signed_out")) {
    screen = identityUnavailable ? "unavailable" : "checking";
  }
  if (screen === "ready") return children;

  const destination = encodeURIComponent(safeSocialReturnTo(returnTo) ?? "/social");
  if (screen === "signed_out" && surface === "social") {
    return (
      <>
        <SiteNav active={nav} showSignIn={false} />
        <SocialSignInGate signInHref={`/login?mode=signin&from=${destination}`} inbox={/^\/messages(?:\?|$)/.test(returnTo)} />
      </>
    );
  }
  const explore = <MapDoorLink>Explore</MapDoorLink>;
  let title = "Checking your account…";
  let lede: string | undefined;
  let primary;
  if (screen === "signed_out") {
    title = `Sign in to use ${name}`;
    lede = "Choose a handle after you sign in to join in.";
    primary = <Link prefetch={false} href={`/login?mode=signin&from=${destination}`}>Sign in</Link>;
  } else if (screen === "needs_handle") {
    title = "Create your handle";
    lede = `Choose the name people will see on ${name}.`;
    primary = <Link<string> href={socialHandleClaimHref(returnTo)}>Create handle</Link>;
  } else if (screen === "suspended") {
    title = "This account is suspended.";
  } else if (screen === "unavailable") {
    title = "We couldn't check your account.";
    const retry = identityUnavailable ? retryIdentity : () => window.location.reload();
    primary = <button type="button" onClick={retry}>Retry</button>;
  }

  return (
    <>
      <SiteNav active={nav} showSignIn={screen !== "signed_out"} />
      <Screen as="main" id="main" title={title} lede={lede} primary={primary} primaryShape="pill" secondary={explore} />
    </>
  );
}
