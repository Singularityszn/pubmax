"use client";

import { useEffect, useRef } from "react";

import SignInButton from "@/components/auth/SignInButton";
import { trackEvent } from "@/lib/analytics";
import { priceContributionSignInReturnTo } from "@/lib/priceContributionIntent";
import { scrollMotionBehavior } from "@/lib/scrollMotion";

export default function VenuePriceSignInGate({
  venueName,
  venueId,
  loading,
  focusOnOpen,
}: {
  venueName: string;
  venueId: string;
  loading: boolean;
  focusOnOpen: boolean;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focusOnOpen) return;
    const frame = requestAnimationFrame(() => {
      const heading = title.current;
      if (!heading || heading.closest("[hidden], [inert]")) return;
      const active = document.activeElement;
      if (active && active !== document.body && !active.matches("#venueTab-overview, .venueHeroLog")) return;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start", behavior: scrollMotionBehavior() });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusOnOpen, venueId]);

  useEffect(() => {
    if (!loading) {
      trackEvent("contribution_gate", { step: "sign_in_required" });
    }
  }, [loading]);

  return (
    <section
      className="venuePriceSignInGate"
      role="region"
      aria-labelledby="venuePriceSignInTitle"
    >
      <h3 ref={title} id="venuePriceSignInTitle" tabIndex={-1}>
        {loading ? "Checking your account" : "Sign in to add a price"}
      </h3>
      {loading ? null : (
        <>
          <p>We’ll bring you back to {venueName}.</p>
          <SignInButton
            onSignInStart={() => trackEvent("pub_price_sign_in_started")}
            next={typeof window === "undefined" ? "/map" : priceContributionSignInReturnTo(window.location.href, venueId) ?? "/map"}
          />
        </>
      )}
    </section>
  );
}
