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
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { applyDrinkPriceUpdatesToMenu } from "@/lib/drinkPriceUpdates";
import { DrinkPricesSection } from "@/app/pubs/[id]/DrinkPricesSection";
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
    "2026-10-01T12:00:00Z",
    "2026-12-01T12:00:00Z",
  ])("prints a public Pint Drop from %s plainly", (observedAt) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-02T12:00:00Z"));
    onTestFinished(() => clock.mockRestore());
    const html = render([pintDropDrink(observedAt)]);
    expect(html).toContain("£4.50");
    expect(html.includes('class="sr-only"> · may have changed')).toBe(false);
    expect(html).not.toContain(observedAt);
    expect(html).not.toContain("Pint Drop");
  });

  it("keeps published prices on their own clock and demo and snapshot rows separate", () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-02T12:00:00Z"));
    onTestFinished(() => clock.mockRestore());
    expect(render([datasetDrink("2026-10-01")])).not.toContain("may have changed");
    expect(render([datasetDrink("2026-01-01")])).not.toContain("may have changed");
    expect(render([overlayDrink()])).not.toContain("may have changed");
    const demo = pintDropDrink("2026-01-01");
    demo.provenance.source = "Pint Drop demo";
    demo.provenance.licence = "demo";
    const html = render([demo]);
    expect(html).toContain(">Demo</span>");
    expect(html).not.toContain("may have changed");
  });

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

it("keeps menu prices visible and only links drinks the pub comparison can accept", () => {
  const beer = { ...datasetDrink(OBSERVED_AT), name: "Abbot Ale", servingSize: "Pint" };
  const coffee = { ...beer, id: "coffee", category: "coffee" as const, name: "Americano", servingSize: undefined };
  const menu = (venueKind: "pub" | "bar", venueName = "The Test Arms") =>
    renderToStaticMarkup(createElement(DrinkMenu, {
      drinks: [beer, coffee], venueName, venueKind, venueId: "venue-uk-w304280244",
    }));
  const bar = menu("bar");
  expect(bar).toContain("Americano");
  expect(bar).toContain("£5.20");
  expect(bar).not.toContain("Compare nearby pubs");
  expect(menu("pub", "Members Only Club")).not.toContain("Compare nearby pubs");
  const pub = menu("pub");
  expect(pub.match(/Compare nearby pubs/g)).toHaveLength(1);
  expect(pub.indexOf("Compare nearby pubs")).toBeLessThan(pub.indexOf("Americano"));
});

it("shows the restricted branch serving but only offers comparisons for the ordinary pint", () => {
  const venueId = "venue-uk-w175596035";
  const beer = {
    venueId, name: "The Troll Cart", lane: "listing-site" as const, standing: "listed" as const,
    category: "beer", servingSize: "Pint", drinkLabel: "Guinness", priceGbp: 3.99,
    sourceUrl: "https://spoons.jackburgess.co.uk/", publisher: "Guinness Index",
    observedAt: OBSERVED_AT, basis: null, sampleSize: null,
  };
  const updates = venueDisplayMenuUpdates([
    { ...beer, menuOnly: true },
    { ...beer, lane: "site-harvest", publisher: "realalefinder.com", drinkLabel: "Sharp's Doom Bar",
      sourceUrl: "https://www.realalefinder.com/beerboard/?the-troll-cart-great-yarmouth", priceGbp: 3.15 },
  ]);
  const drinks = applyDrinkPriceUpdatesToMenu(venueId, [], updates);
  expect(drinks).toHaveLength(2);
  const line = (name: string) => renderToStaticMarkup(createElement(DrinkMenu, {
    venueId, venueKind: "pub", venueName: beer.name, drinks: drinks.filter(drink => drink.name === name),
  }));
  const extra = line("Guinness");
  expect(extra).toContain("£3.99");
  expect(extra).not.toContain("Compare nearby pubs");
  expect(line("Sharp's Doom Bar")).toContain("Compare nearby pubs");
});

it.each([
  [undefined, "Pint (assumed)"],
  ["Pint", "Pint"],
  ["330ml", "330ml"],
] as const)("distinguishes a Pint Prices table from its stated serving of %s in both menus", (servingSize, text) => {
  const venueId = "venue-uk-w361337827";
  const beer = {
    venueId, name: "Air Hostess", lane: "listing-site" as const, standing: "listed" as const,
    category: "beer", servingSize, drinkLabel: "AMSTEL", priceGbp: 4.8,
    sourceUrl: "https://www.pint-prices.com/pub/NG12%204EA/The%20Air%20Hostess", publisher: "Pint Prices",
    observedAt: "2026-07-03T23:10:47+00:00", basis: null, sampleSize: null,
  };
  const drinks = applyDrinkPriceUpdatesToMenu(venueId, [], venueDisplayMenuUpdates([beer]));
  const map = renderToStaticMarkup(createElement(DrinkMenu, {
    venueId, venueKind: "pub", venueName: beer.name, drinks,
  }));
  const page = renderToStaticMarkup(createElement(DrinkPricesSection, {
    prices: { status: "ready", rows: [beer] },
  }));
  for (const menu of [map, page]) {
    expect(menu).toContain("£4.80");
    expect(menu).toContain(">" + text + "<");
  }
  expect(drinks[0]?.servingSize).toBe(servingSize);
});
