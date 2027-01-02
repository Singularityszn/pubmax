"use client";

// Lazy shell extras (perf lane). Everything here renders NOTHING on first
// paint (each is gated on client-side state: an active plan, a first-run
// flag, a prompt budget, a saved Pub Pal), so none of it belongs in the
// critical first-load bundle of every route. next/dynamic with ssr:false
// moves each component and its import graph (NightModeCard alone pulls the
// plan/TfL/recap stack) into lazily fetched chunks. Mounting a dynamic component
// starts its fetch immediately, so this host waits through the current route's
// useful-state window before it mounts those components.
//
// The check for a held check-in mounts immediately because it is startup
// infrastructure, not optional presentation. Native presentation extras release immediately.

import nextDynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

// Console-only easter egg. Imported directly rather than lazily: it is a few
// lines that render null, so its own chunk would cost more than it saves.
import CellarNotice from "@/components/CellarNotice";
import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import NativeBackGesture from "@/components/native/NativeBackGesture";
import PlanMutationOutboxWake from "@/components/plan/PlanMutationOutboxWake";
import { isBusinessPath } from "@/lib/businessRoute";
import { finishFirstRunJoin } from "@/lib/firstRunJoin";
import { endGuestPlanAskOutsideItsLogin, guestPlanAsked } from "@/lib/guestPlanAsk";
import { firstRunTourRequested, subscribeFirstRunTourRequest } from "@/lib/firstRunTourRequest";
import { ACTIVE_PLAN_CHANGE_EVENT, ACTIVE_PLAN_KEY } from "@/lib/savedPlanKeys";
import { isNativeApp } from "@/lib/nativePlatform";
import { nightModeEndingRequested, subscribeNightModeEndingRequest } from "@/lib/nightModeEndingRequest";
import { liveSharesLeftOwed, subscribeLiveShareNoted } from "@/lib/liveLocationDeparture";

// A part whose file does not load, such as on a page opened without signal,
// shows nothing. An error here would replace the whole page.
const nothing = () => ({ default: () => null });

const MessageOnlineHeartbeat = nextDynamic(() => import("@/components/messages/MessageOnlineHeartbeat").catch(nothing), { ssr: false });

const DEFERRED_SHELL_FALLBACK_MS = 30_000;
const E2E_DEFER_SHELL_RELEASE_KEY = "pubmax:e2e-defer-shell:v1";

const NightCards = nextDynamic(() => import("@/components/night/NightCards").catch(nothing), {
  ssr: false,
});
const PubPalSummon = nextDynamic(() => import("@/components/pubpal/PubPalSummon").catch(nothing), {
  ssr: false,
});
const FirstRunTour = nextDynamic(() => import("@/components/onboarding/FirstRunTour").catch(nothing), {
  ssr: false,
});
const NativeShellChrome = nextDynamic(() => import("@/components/native/NativeShellChrome").catch(nothing), {
  ssr: false,
});
const NativeSystemBars = nextDynamic(() => import("@/components/native/NativeSystemBars").catch(nothing), {
  ssr: false,
});
const NativeDeepLinks = nextDynamic(() => import("@/components/native/NativeDeepLinks").catch(nothing), {
  ssr: false,
});
const LiveLocationLeftNotice = nextDynamic(() => import("@/components/plan/LiveLocationLeftNotice").catch(nothing), {
  ssr: false,
});

export default function DeferredShellExtras() {
  const [ready, setReady] = useState(false);
  const [planHeld, setPlanHeld] = useState(false);
  const [onlineReady, setOnlineReady] = useState(false);
  const { user, identityResolved } = useAuth();
  const pathname = usePathname();
  const tourRequested = useSyncExternalStore(subscribeFirstRunTourRequest, firstRunTourRequested, () => false);
  const leftLive = useSyncExternalStore(subscribeLiveShareNoted, liveSharesLeftOwed, () => false);
  const endingRequested = useSyncExternalStore(subscribeNightModeEndingRequest, nightModeEndingRequested, () => false);

  useEffect(() => {
    const release = () => setReady(true);
    if (isNativeApp()) {
      const nativeRelease = window.setTimeout(release, 0);
      return () => window.clearTimeout(nativeRelease);
    }
    try {
      if (window.localStorage.getItem(E2E_DEFER_SHELL_RELEASE_KEY) === "now") {
        release();
        return;
      }
    } catch (storageError) {
      void storageError;
    }

    const fallback = window.setTimeout(release, DEFERRED_SHELL_FALLBACK_MS);
    return () => window.clearTimeout(fallback);
  }, []);

  // A person with a Plan on this device gets the way back to it once the page has loaded,
  // or as soon as this tab or another one saves the Plan.
  useEffect(() => {
    const show = () => {
      try {
        if (document.readyState === "complete" && window.localStorage.getItem(ACTIVE_PLAN_KEY)) setPlanHeld(true);
      } catch {
        // Blocked storage holds no Plan.
      }
    };
    const timer = window.setTimeout(show, 0);
    const events = ["load", ACTIVE_PLAN_CHANGE_EVENT, "storage"];
    events.forEach((name) => window.addEventListener(name, show));
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, show));
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setOnlineReady(true), DEFERRED_SHELL_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const signedIn = Boolean(user);
  useEffect(() => {
    if (signedIn) void finishFirstRunJoin();
  }, [signedIn]);
  // The claim needs the account's identity, which a slow connection can deliver seconds after the session.
  const claimFor = identityResolved ? user?.id : undefined;
  useEffect(() => {
    if (claimFor && guestPlanAsked()) void import("@/lib/guestPlanClaim").then((claim) => claim.keepGuestPlanAskedFor(claimFor), () => undefined);
  }, [claimFor]);
  // A person who leaves the login that a Plan's line opened takes no Plan, and neither does the next person to sign in here.
  const { signedOut } = useViewerSession();
  useEffect(() => {
    if (signedOut) endGuestPlanAskOutsideItsLogin(window.location);
  }, [signedOut, pathname]);

  const outbox = (
    <>
      <NativeBackGesture />
      <PlanMutationOutboxWake />
      {user && (onlineReady || pathname === "/messages" || pathname?.startsWith("/messages/")) ? <MessageOnlineHeartbeat /> : null}
    </>
  );

  if (isBusinessPath(pathname)) return outbox;

  // One stable slot per extra, so the tour a reader asked for keeps its step
  // when the deferred extras release around it.
  return (
    <>
      {outbox}
      {ready || endingRequested || planHeld ? <NightCards showMorning={ready || planHeld} showPrompts={ready} /> : null}
      {ready ? <PubPalSummon /> : null}
      {ready || tourRequested ? <FirstRunTour /> : null}
      {ready || leftLive ? <LiveLocationLeftNotice /> : null}
      {ready ? (
        <>
          <NativeShellChrome />
          <NativeSystemBars />
          <NativeDeepLinks />
        </>
      ) : null}
      <CellarNotice />
    </>
  );
}
