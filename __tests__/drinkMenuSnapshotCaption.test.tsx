// The venue Drinks caption, and WHICH question each lane's caption answers.
//
// Captain ruling 2026-09-05: the per-drink price lane (drink_price_updates) is
// a STATIC SNAPSHOT. Its only permitted source (Wetherspoons) publishes no
// per-drink web prices, so nothing may lawfully advance the file. A row from it
// must therefore be DATED and never carry a staleness warning: "Last seen" over
// a lane doing exactly what it was ruled to do is a warning about nothing, and
// the words come from lib/dataFreshness.ts so a drinker, a page caption and the
// freshness audit cannot drift into three vocabularies.
//
// The bundled pint dataset IS re-collected, so its rows keep the currency claim
// they always had, measured against the price-authority window. So does a Pint
// Drop: a drinker's live contribution carries its own seen date and is never a
// snapshot of anything, so the snapshot caption is keyed on the DECLARED
// snapshot lane and never on "not the dataset".

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import DrinkMenu from "@/components/drinks/DrinkMenu";

import type { Drink } from "@/lib/drinks";

const OBSERVED_AT = "2026-08-21T15:44:29.901Z";

function overlayDrink(): Drink {
  return {
    id: "drink-overlay",
    category: "beer",
    name: "Lucky Saint 0.5%",
    priceGbp: 4.6,
    provenance: {
      source: "Wetherspoons",
      sourceUrl: "https://www.jdwetherspoon.com/",
      licence: "first-party",
      observedAt: OBSERVED_AT,
      lane: "drink-price-update",
    },
  };
}

function datasetDrink(observedAt: string): Drink {
  return {
    id: "drink-dataset",
    category: "beer",
    name: "House lager",
    priceGbp: 5.2,
    provenance: {
      source: "app-dataset",
      sourceUrl: "https://example.invalid/menu",
      licence: "CC BY-SA",
      observedAt,
      lane: "dataset",
    },
  };
}

function pintDropDrink(observedAt: string): Drink {
  // The shape lib/pintDropDrinks.ts mints: a community contribution, no lane.
  return {
    id: "pint-drop-abc",
    category: "beer",
    name: "Lager",
    priceGbp: 4.5,
    provenance: {
      source: "Pint Drop",
      licence: "community contribution",
      observedAt,
    },
  };
}

function render(drinks: Drink[]): string {
  return renderToStaticMarkup(
    createElement(DrinkMenu, { drinks, venueName: "The Test Arms" }),
  );
}

describe("menu price evidence stays internal", () => {
  it.each([
    [overlayDrink(), "£4.60"],
    [datasetDrink(OBSERVED_AT), "£5.20"],
    [pintDropDrink(OBSERVED_AT), "£4.50"],
  ] as const)("keeps the amount without an observation caption", (drink, figure) => {
    const html = render([drink]);
    expect(html).toContain(figure);
    expect(html).not.toContain("<time");
    expect(html).not.toContain(OBSERVED_AT);
    expect(html).not.toContain("Last seen");
    expect(html).not.toContain("Records from");
    expect(html).not.toContain('class="drinkProvChip sourced"');
  });
});
