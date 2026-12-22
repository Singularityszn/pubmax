"use client";

import { useEffect, useRef, useState } from "react";

import { validateCommunityPrice } from "@/lib/communityPrice";
import VenuePriceField from "../VenuePriceField";
import type { DrinkCategory } from "@/lib/drinks";
import { priceDraftForSignIn } from "@/lib/priceSignInDraft";
import SignInButton from "@/components/auth/SignInButton";
import { trackEvent } from "@/lib/analytics";
import { priceContributionSignInReturnTo } from "@/lib/priceContributionIntent";
import { scrollMotionBehavior } from "@/lib/scrollMotion";

export default function VenuePriceSignInGate({
  venueName,
  venueId,
  loading,
  category,
  focusOnOpen,
}: {
  venueName: string;
  venueId: string;
  loading: boolean;
  category: DrinkCategory;
  focusOnOpen: boolean;
}) {
  const [price, setPrice] = useState("");
  const selected = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const result = validateCommunityPrice({ venueId, drinkCategory: category, priceGbp: price });
  const next = typeof window === "undefined" ? null : priceContributionSignInReturnTo(window.location.href, venueId);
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
        {loading ? "Checking your account" : "What did you pay?"}
      </h3>
      {loading ? null : (
        <>
          <VenuePriceField
            category={category}
            venueName={venueName}
            value={price}
            errorId={price && !result.ok ? "draftPriceError" : undefined}
            onChange={(value) => {
              setPrice(value);
              if (!selected.current && validateCommunityPrice({ venueId, drinkCategory: category, priceGbp: value }).ok) {
                selected.current = true;
                trackEvent("pub_price_selected");
              }
            }}
          />
          <p>A free account posts your price at {venueName} under your name. It waits here while you sign in, and you check it before you post.</p>
          {price && !result.ok ? <p id="draftPriceError" role="status">{result.error}</p> : (
            <SignInButton
              onSignInStart={() => {
                trackEvent("pub_price_sign_in_started");
                return priceDraftForSignIn(venueId, category, price, next);
              }}
              next={next ?? "/map"}
            />
          )}
        </>
      )}
    </section>
  );
}
