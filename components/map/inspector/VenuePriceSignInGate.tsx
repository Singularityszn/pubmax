"use client";

import { useEffect, useRef, useState } from "react";

import { validateCommunityPrice } from "@/lib/communityPrice";
import VenuePriceField from "../VenuePriceField";
import type { DrinkCategory } from "@/lib/drinks";
import { priceDraftForSignIn } from "@/lib/priceSignInDraft";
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
          <p>Sign in to save your price at {venueName}. Check the amount before you post it.</p>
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
