"use client";

import { useEffect, useRef } from "react";
import type { Route } from "next";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { HeldPriceHere } from "@/components/map/useHeldPrice";
import { trackEvent } from "@/lib/analytics";
import { drinkMeasureName, measureIsPint } from "@/lib/drinkMeasure";
import { declineHeldPrice, markHeldPriceInTab, removeHeldPrice } from "@/lib/heldPrice";
import type { PriceCurrency } from "@/lib/formatGbp";
import { formatPrice } from "@/lib/venues";
import "./heldPriceCard.css";

function priceLine({ priceGbp, serving }: HeldPriceHere, currency: PriceCurrency): string {
  const measure = serving && !measureIsPint(serving.measure) ? drinkMeasureName(serving.measure, serving.measureLabel) : "";
  return [formatPrice(Number(priceGbp), currency), serving?.drink, measure].filter(Boolean).join(" · ");
}

function typedDay(typedAt: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long" }).format(typedAt);
}

const FIELDS_AFTER_REMOVE = [".vpsubInput", ".venueHeroLog", "[id$='venueTab-overview']"];

/** The card took the focused button with it, so the keyboard goes to the price field, or to the pub's own controls. */
export function focusAfterRemove(): void {
  requestAnimationFrame(() => {
    const shown = FIELDS_AFTER_REMOVE.map((field) => document.querySelector<HTMLElement>(field));
    shown.find((field) => field && field.checkVisibility?.() !== false)?.focus();
  });
}

/** Another person may hold this device now, so only the tab that typed the price calls it theirs. */
export default function HeldPriceCard({ held, returnTo, onSignIn, onRemove, logHref, focusOnShow = false, currency = "GBP" }: {
  held: HeldPriceHere;
  /** Where a sign-in or a new handle comes back to. */
  returnTo: string;
  onSignIn?: () => void;
  onRemove: () => void;
  /** The form that posts it, once the account can post. */
  logHref?: Route;
  /** The person has just tapped Log it, and the form they were on is gone. */
  focusOnShow?: boolean;
  currency?: PriceCurrency;
}) {
  const status = useRef<HTMLParagraphElement>(null);
  const postHref = logHref ?? (`/u/you?returnTo=${encodeURIComponent(returnTo)}` as Route);
  const guest = held.owner === null;
  const earlier = guest && !held.typedHere;
  const offer = guest && held.fromToday && !held.declined;
  useEffect(() => {
    if (offer) trackEvent("contribution_gate", { step: "sign_in_required" });
  }, [offer, held.id]);
  useEffect(() => {
    if (focusOnShow) status.current?.focus();
  }, [focusOnShow]);

  let next = "Sign in with a free account before midnight, then tap once to put it on this pub’s page.";
  if (!held.fromToday) next = `Typed on ${typedDay(held.typedAt)}, so it can’t go up as today’s price. Paid again? Log the new price.`;
  else if (!guest) next = logHref ? "Tap once to put it on this pub’s page." : "Choose a handle to put it on this pub’s page.";
  else if (earlier) next = `If it’s yours: ${next.charAt(0).toLowerCase()}${next.slice(1)}`;

  return (
    <section className="heldPriceCard" aria-label="Saved price">
      <p ref={status} tabIndex={-1} className="heldPriceCardPrice" role="status">
        <span>{earlier ? "Saved here earlier:" : guest ? "Your price" : "Saved price"}</span> <strong>{priceLine(held, currency)}</strong>
      </p>
      <p>Saved on this device. It isn’t on this pub’s page yet.</p>
      {guest && held.declined && held.fromToday ? null : <p>{next}</p>}
      <div className="heldPriceCardActions">
        {guest && held.fromToday ? (
          <Button asChild variant={held.declined ? "ghost" : undefined}>
            <Link<string>
              href={`/login?mode=signup&from=${encodeURIComponent(returnTo)}`}
              onClick={() => {
                markHeldPriceInTab(held.id, "asked");
                trackEvent("pub_price_sign_in_started");
                onSignIn?.();
              }}
            >
              {earlier ? "Sign in to post it" : "Sign in"}
            </Link>
          </Button>
        ) : null}
        {offer && !earlier ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              declineHeldPrice(held.id);
              status.current?.focus();
            }}
          >
            Not now
          </Button>
        ) : null}
        {!guest && held.fromToday ? (
          <Button asChild>
            <Link<string> href={postHref}>{logHref ? "Log it" : "Choose a handle"}</Link>
          </Button>
        ) : null}
        <Button
          type="button"
          variant={held.fromToday ? "ghost" : "secondary"}
          onClick={() => {
            removeHeldPrice(held.id);
            onRemove();
          }}
        >
          Remove
        </Button>
      </div>
    </section>
  );
}

/** Above a signed-in form that opened on the saved price. The form's own "Log it" is the one tap. */
export function HeldPriceNote({ held, posting, onRemove }: { held: HeldPriceHere; posting: boolean; onRemove: () => void }) {
  return (
    <div className="heldPriceNote" role="status">
      {held.unsure || (held.sending && !posting) ? (
        <p>
          This price may already be up. <Link href={`/pubs/${encodeURIComponent(held.venueId)}`}>Check this pub’s prices</Link> before you log it again.
        </p>
      ) : <p>This price was saved on this device earlier. It goes up when you tap Log it.</p>}
      <Button type="button" variant="ghost" onClick={() => { removeHeldPrice(held.id); onRemove(); }}>Remove</Button>
    </div>
  );
}
