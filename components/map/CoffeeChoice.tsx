"use client";

import { useEffect, useState } from "react";

import CoffeePintPairings from "@/components/map/CoffeePintPairings";
import MeetingInvite from "@/components/map/MeetingInvite";
import PriceBadge from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import { COFFEE_CHOICE_PARAM, coffeeChoiceSlug } from "@/lib/coffeeChoiceParam";
import { coffeePilotDrinkLabel, type CoffeePilotCafe, type CoffeePilotDrink } from "@/lib/coffeePilot";
import { formatGbp } from "@/lib/formatGbp";
import { coffeeCafeMapUrl } from "@/lib/venueMapUrl";

type Choice = { drink: CoffeePilotDrink | null; budget: string; meetAt: string; linked: string | null };

/** A newly followed link chooses the drink. After that, the person's own choice stands. */
function openingChoice(cafe: CoffeePilotCafe, saved: Record<string, unknown>, linked: string | null): Partial<Choice> {
  const linkedDrink = cafe.prices.find((price) => coffeeChoiceSlug(price.drink) === linked)?.drink;
  const savedDrink = cafe.prices.find((price) => price.drink === saved.drink)?.drink;
  const drink = linkedDrink && saved.linked !== linked ? linkedDrink : savedDrink ?? linkedDrink;
  return {
    linked,
    ...(drink ? { drink } : {}),
    ...(typeof saved.budget === "string" ? { budget: saved.budget } : {}),
    ...(typeof saved.meetAt === "string" ? { meetAt: saved.meetAt } : {}),
  };
}

/** One chosen coffee, shared by the invitation and the nearby pints. */
export default function CoffeeChoice({ cafe, onOpenPub }: { cafe: CoffeePilotCafe; onOpenPub?: (id: string) => void }) {
  const [choice, setChoice] = useState<Choice>({
    drink: cafe.prices[0]?.drink ?? null, budget: "10.00", meetAt: "", linked: null,
  });
  const [inviteOpen, setInviteOpen] = useState(false);
  const storageKey = `coffee-pint:${cafe.id}`;

  useEffect(() => {
    const linked = new URLSearchParams(window.location.search).get(COFFEE_CHOICE_PARAM);
    let saved: Record<string, unknown> = {};
    try { saved = JSON.parse(sessionStorage.getItem(storageKey) || "null") ?? {}; } catch { /* Storage may be unavailable. */ }
    const opening = openingChoice(cafe, saved, linked);
    queueMicrotask(() => setChoice((current) => ({ ...current, ...opening })));
    // The saved choice is read once, when the cafe opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  function change(next: Partial<Choice>) {
    const updated = { ...choice, ...next };
    setChoice(updated);
    try { sessionStorage.setItem(storageKey, JSON.stringify(updated)); } catch { /* Continue without storage. */ }
  }

  const selected = cafe.prices.find((price) => price.drink === choice.drink) ?? null;

  return (
    <>
      <fieldset className="coffeePilotPrices">
        <legend>Choose your coffee</legend>
        {cafe.prices.map((price) => (
          <label key={price.drink} className="coffeePilotPrice">
            <input type="radio" name={`coffee-${cafe.id}`} value={price.drink}
              checked={price.drink === choice.drink} onChange={() => change({ drink: price.drink })} />
            <span className="coffeePilotDrink">{coffeePilotDrinkLabel(price.drink)}</span>
            <PriceBadge className="coffeePilotFigure">{formatGbp(price.priceGbp)}</PriceBadge>
          </label>
        ))}
      </fieldset>

      {selected ? (
        <div className="coffeeMeet">
          <Button type="button" variant="primary" aria-expanded={inviteOpen}
            onClick={() => setInviteOpen(!inviteOpen)}>
            Meet here
          </Button>
          {inviteOpen ? (
            <MeetingInvite
              key={selected.drink}
              place={cafe}
              path={coffeeCafeMapUrl(cafe.id, selected.drink)}
              drink={`${coffeePilotDrinkLabel(selected.drink)} ${formatGbp(selected.priceGbp)}`}
              value={choice.meetAt}
              onValueChange={(meetAt) => change({ meetAt })}
            />
          ) : null}
        </div>
      ) : null}

      {onOpenPub ? (
        <CoffeePintPairings
          cafe={cafe}
          coffeePence={selected ? Math.round(selected.priceGbp * 100) : null}
          budget={choice.budget}
          onBudgetChange={(budget) => change({ budget })}
          onOpenPub={onOpenPub}
        />
      ) : null}
    </>
  );
}
