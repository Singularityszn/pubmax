"use client";

import { useEffect } from "react";
import type { Route } from "next";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { HeldPriceHere } from "@/components/map/useHeldPrice";
import { trackEvent } from "@/lib/analytics";
import { drinkMeasureName, measureIsPint } from "@/lib/drinkMeasure";
import { declineHeldPrice, removeHeldPrice } from "@/lib/heldPrice";
import { formatPrice } from "@/lib/venues";
import "./heldPriceCard.css";

function priceLine({ priceGbp, serving }: HeldPriceHere): string {
  const measure = serving && !measureIsPint(serving.measure) ? drinkMeasureName(serving.measure, serving.measureLabel) : "";
  return [formatPrice(Number(priceGbp.replace(",", "."))), serving?.drink, measure].filter(Boolean).join(" · ");
}

function typedDay(typedAt: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long" }).format(typedAt);
}

/** A saved price in the person's own words. Nothing here may say or suggest that anybody else can see it. */
export default function HeldPriceCard({ held, returnTo, onSignIn, onRemove, logHref }: {
  held: HeldPriceHere;
  /** Where a sign-in or a new handle comes back to. */
  returnTo: string;
  onSignIn?: () => void;
  onRemove?: () => void;
  /** The form that posts it, once the account can post. */
  logHref?: Route;
}) {
  const postHref = logHref ?? (`/u/you?returnTo=${encodeURIComponent(returnTo)}` as Route);
  const guest = held.owner === null;
  const offer = guest && held.fromToday && !held.declined;
  useEffect(() => {
    if (offer) trackEvent("contribution_gate", { step: "sign_in_required" });
  }, [offer, held.id]);

  const signIn = (
    <Link<string>
      href={`/login?mode=signup&from=${encodeURIComponent(returnTo)}`}
      onClick={() => {
        trackEvent("pub_price_sign_in_started");
        onSignIn?.();
      }}
    >
      Sign in
    </Link>
  );
  let next = "Sign in with a free account before midnight, then tap once to put it on this pub’s page.";
  if (!held.fromToday) next = `You typed it on ${typedDay(held.typedAt)}, so it can’t go up as today’s price. Paid again? Log the new price.`;
  else if (!guest) next = logHref ? "Tap once to put it on this pub’s page." : "Choose a handle to put it on this pub’s page.";

  return (
    <section className="heldPriceCard" aria-label="Your saved price">
      <p className="heldPriceCardPrice" role="status">
        <span>Your price</span> <strong>{priceLine(held)}</strong>
      </p>
      <p>Saved on this phone. Nobody else can see it yet.</p>
      {guest && held.declined && held.fromToday ? null : <p>{next}</p>}
      <div className="heldPriceCardActions">
        {offer ? <Button asChild>{signIn}</Button> : null}
        {offer ? <Button type="button" variant="secondary" onClick={() => declineHeldPrice(held.id)}>Not now</Button> : null}
        {guest && held.fromToday && held.declined ? <Button asChild variant="ghost">{signIn}</Button> : null}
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
            onRemove?.();
          }}
        >
          Remove
        </Button>
      </div>
    </section>
  );
}

/** Above a signed-in form that opened on the saved price. The form's own "Log it" is the one tap. */
export function HeldPriceNote({ held, onRemove }: { held: HeldPriceHere; onRemove: () => void }) {
  return (
    <div className="heldPriceNote" role="status">
      <p>Your price from before you signed in. Only you can see it until you tap Log it.</p>
      <Button type="button" variant="ghost" onClick={() => { removeHeldPrice(held.id); onRemove(); }}>Remove</Button>
    </div>
  );
}
