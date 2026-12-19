"use client";

import { useEffect, useRef, useState } from "react";

import { validateCommunityPrice } from "@/lib/communityPrice";
import { drinkLaneNoun } from "@/lib/drinkLanes";
import type { DrinkCategory } from "@/lib/drinks";
import { keepPriceForSignIn } from "@/lib/priceSignInDraft";
import SignInButton from "@/components/auth/SignInButton";
import { trackEvent } from "@/lib/analytics";
import { priceContributionSignInReturnTo } from "@/lib/priceContributionIntent";

export default function VenuePriceSignInGate({
  venueName,
  venueId,
  loading,
  category,
}: {
  venueName: string;
  venueId: string;
  loading: boolean;
  category: DrinkCategory;
}) {
  const [price, setPrice] = useState("");
  const selected = useRef(false);
  const result = validateCommunityPrice({ venueId, drinkCategory: category, priceGbp: price });
  const next = typeof window === "undefined" ? null : priceContributionSignInReturnTo(window.location.href, venueId);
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
      <h3 id="venuePriceSignInTitle" tabIndex={-1}>
        {loading ? "Checking your account" : "What did you pay?"}
      </h3>
      {loading ? (
        <p>Checking whether you&rsquo;re signed in.</p>
      ) : (
        <>
          <label className="vpsubField">
            <span className="vpsubCurrency" aria-hidden="true">£</span>
            <input
              className="vpsubInput"
              type="text"
              inputMode="decimal"
              maxLength={6}
              autoComplete="off"
              placeholder="4.20"
              aria-label={`Price for ${drinkLaneNoun(category)} at ${venueName}, in pounds`}
              value={price}
              onChange={(event) => {
                const value = event.target.value.replace(/[^\d.,]/g, "");
                setPrice(value);
                if (!selected.current && validateCommunityPrice({ venueId, drinkCategory: category, priceGbp: value }).ok) {
                  selected.current = true;
                  trackEvent("pub_price_selected");
                }
              }}
            />
          </label>
          <p>Sign in to save your price at {venueName}. You can check it first.</p>
          {price && !result.ok ? <p role="status">{result.error}</p> : (
            <SignInButton
              onSignInStart={() => {
                keepPriceForSignIn(venueId, category, next ? price : "");
                trackEvent("pub_price_sign_in_started");
              }}
              next={next ?? "/map"}
            />
          )}
        </>
      )}
    </section>
  );
}
