"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

import { validateCommunityPrice } from "@/lib/communityPrice";
import { loggedPriceMax } from "@/lib/loggedPriceMax";
import VenuePriceField from "../VenuePriceField";
import HeldPriceCard, { focusAfterRemove } from "../HeldPriceCard";
import type { HeldPriceHere } from "../useHeldPrice";
import type { DrinkCategory } from "@/lib/drinks";
import type { PriceCurrency } from "@/lib/formatGbp";
import { trackEvent } from "@/lib/analytics";
import { HELD_PRICE_BLOCKED_LINE, HELD_PRICE_INVITE_LINE, holdPrice } from "@/lib/heldPrice";
import { haptic } from "@/lib/nativeHaptics";
import { scrollMotionBehavior } from "@/lib/scrollMotion";

export default function VenuePriceSignInGate({
  venueName,
  venueId,
  loading,
  category,
  focusOnOpen,
  held,
  owner,
  returnTo,
  currency = "GBP",
}: {
  venueName: string;
  venueId: string;
  loading: boolean;
  category: DrinkCategory;
  focusOnOpen: boolean;
  held: HeldPriceHere | null;
  /** An account with no handle yet, or null for a guest. */
  owner: string | null;
  returnTo: string;
  currency?: PriceCurrency;
}) {
  const [price, setPrice] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const selected = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const checkPrice = (priceGbp: string) => validateCommunityPrice({ venueId, drinkCategory: category, priceGbp }, loggedPriceMax(category));
  const result = checkPrice(price);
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

  function logPrice() {
    if (!result.ok) return;
    if (!holdPrice(result.value, { owner })) return setBlocked(true);
    trackEvent("pub_price_saved_on_phone");
    haptic("contribution-kept");
    setPrice("");
    setJustSaved(true);
  }

  const saved = held?.fromToday === true;
  return (
    <section
      className="venuePriceSignInGate"
      role="region"
      aria-labelledby="venuePriceSignInTitle"
    >
      <h3 ref={title} id="venuePriceSignInTitle" tabIndex={-1}>
        {loading ? "Loading…" : saved ? (held.owner || held.typedHere ? "Your price is saved" : "A price is saved here") : "What did you pay?"}
      </h3>
      {loading ? null : (
        <>
          {held ? <HeldPriceCard key={held.id} held={held} returnTo={returnTo} focusOnShow={justSaved} onRemove={focusAfterRemove} currency={currency} /> : null}
          {saved ? null : (
            <>
              <VenuePriceField
                category={category}
                venueName={venueName}
                currency={currency}
                value={price}
                errorId={price && !result.ok ? "draftPriceError" : undefined}
                onChange={(value) => {
                  setPrice(value);
                  if (!selected.current && checkPrice(value).ok) {
                    selected.current = true;
                    trackEvent("pub_price_selected");
                  }
                }}
                submit={{ log: logPrice, disabled: !result.ok, checking: false, logging: false }}
              />
              {price && !result.ok ? <p id="draftPriceError" role="status">{result.error}</p> : <p>{HELD_PRICE_INVITE_LINE}</p>}
              {blocked ? (
                <p role="alert">
                  {HELD_PRICE_BLOCKED_LINE}{" "}
                  <Link<string> href={`/login?mode=signup&from=${encodeURIComponent(returnTo)}`}>Sign in</Link>
                </p>
              ) : null}
            </>
          )}
        </>
      )}
    </section>
  );
}
