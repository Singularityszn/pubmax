"use client";

import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import FirstRunOnboarding from "@/components/onboarding/FirstRunOnboarding";
import { webOnboardingStartRequested } from "@/lib/firstRunRoute";
import { hasSeenTour } from "@/lib/firstRunTour";
import { LANDING_NEAR_HREF } from "@/lib/landingHero";
import { consumeNativeFirstRunHandoff, readNativeFirstRunStep } from "@/lib/nativeFirstRun";
import { isNativeApp } from "@/lib/nativePlatform";

const NATIVE_ONBOARDING_EXIT_PATH = "/tonight";

type ReviewedArea = {
  name: string;
  transportAnchor: string;
};

type EligibilityDecision = {
  allowed: boolean;
  fallback: Route;
  /** Where Skip lands: Tonight in the shell, the hero's own door on the web. */
  skipHref: Route;
};

/**
 * Fail-closed route boundary for /onboarding. The stateful onboarding UI is
 * mounted after a native entry handoff or while a native journey is unfinished.
 * On the web, it mounts when /near's first-run chip sent a first-time visitor
 * with the start mark (components/nearme/NearOnboardingChip.tsx). A start-marked visit that already holds the seen mark (browser
 * Back after finishing or skipping) goes on to the hero's own door, any other
 * web visit returns home, and an ineligible native visit returns to Tonight.
 */
export default function FirstRunOnboardingGate({
  reviewedAreas,
}: {
  reviewedAreas: ReviewedArea[];
}) {
  const router = useRouter();
  const decision = useRef<EligibilityDecision | null>(null);
  const [skipHref, setSkipHref] = useState<Route | null>(null);

  useEffect(() => {
    if (!decision.current) {
      const isNative = isNativeApp();
      const webStart = !isNative && webOnboardingStartRequested(window.location.search);
      decision.current = {
        // The shell can start through its handoff or resume unfinished progress. A browser is let in
        // only when the landing hero said it meant to start (the web start
        // mark) and the visitor has not met the journey yet (the seen mark).
        allowed: isNative
          ? consumeNativeFirstRunHandoff(isNative) || readNativeFirstRunStep() !== null
          : webStart && !hasSeenTour(),
        fallback: isNative ? NATIVE_ONBOARDING_EXIT_PATH : webStart ? LANDING_NEAR_HREF : "/",
        // The landing hero is the one web door in, so a web Skip goes where
        // that tap was going before the journey stepped in front of it.
        skipHref: isNative ? NATIVE_ONBOARDING_EXIT_PATH : LANDING_NEAR_HREF,
      };
    }

    if (!decision.current.allowed) {
      router.replace<string>(decision.current.fallback);
      return;
    }

    let cancelled = false;
    const { skipHref: target } = decision.current;
    void Promise.resolve().then(() => {
      if (!cancelled) setSkipHref(target);
    });
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (!skipHref) {
    return <main
        id="main"
        className="firstRunOnboarding firstRunOnboardingGate"
        aria-busy="true"
      />;
  }

  return <FirstRunOnboarding reviewedAreas={reviewedAreas} skipHref={skipHref} />;
}
