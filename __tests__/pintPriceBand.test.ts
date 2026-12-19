// Keep the normal band for legacy readings and unmarked amounts. Below £2
// a pub pin needs a named, full pint on a matching published source page.

import { expandUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { computeAboutStats } from "@/lib/aboutStats";
import { CHAIN_PINT_MAX_GBP, CHAIN_PINT_MIN_GBP } from "@/lib/harvest/chainMenuPrices";
import { CATEGORY_PRICE_BANDS } from "@/lib/harvest/ukPriceCrawl";
import {
  PINT_PRICE_BAND_GBP,
  isCurrentVenueRow,
  isLivePintBundleRow,
  isLivePintPriceRow,
  isLivePriceRow,
  isOutOfBandPriceRow,
} from "@/lib/priceRowEligibility.mjs";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { SlimVenue } from "@/lib/venuesSlim";
import { pubPintRows } from "@/lib/pubPintRows";
import { defined } from "@/__tests__/helpers/defined";

const ROOT = process.cwd();

function datasetRows(): VenuePrice[] {
  return JSON.parse(
    readFileSync(join(ROOT, "public", "data", "pint_prices_app_dataset.json"), "utf8"),
  ) as VenuePrice[];
}

function row(over: Partial<VenuePrice>): VenuePrice {
  return {
    app_price_id: "app_price_test",
    pub_name: "The Test Arms",
    pint_name: "Lager",
    price_gbp: 5,
    price_text: "£5.00",
    address: "1 Test Street, London SE1 1AA",
    latitude: 51.5,
    longitude: -0.1,
    primary_borough: "Southwark",
    boroughs_visible: "Southwark",
    source_datasets: "",
    data_quality_notes: "",
    comment: "",
    description: "",
    website: "",
    booking_link: "",
    image_url: "",
    pub_url: "",
    ...over,
  } as VenuePrice;
}

describe("one pint band for every price lane", () => {
  it("is the band the harvest and chain lanes already drop figures outside", () => {
    expect(CATEGORY_PRICE_BANDS.beer).toEqual(PINT_PRICE_BAND_GBP);
    expect(CHAIN_PINT_MIN_GBP).toBe(PINT_PRICE_BAND_GBP.minGbp);
    expect(CHAIN_PINT_MAX_GBP).toBe(PINT_PRICE_BAND_GBP.maxGbp);
  });

  it("reads the edges of the band as prices and anything past them as not", () => {
    expect(isLivePriceRow(row({ price_gbp: 2 }))).toBe(true);
    expect(isLivePriceRow(row({ price_gbp: 12 }))).toBe(true);
    expect(isLivePriceRow(row({ price_gbp: 1.99 }))).toBe(false);
    expect(isLivePriceRow(row({ price_gbp: 13 }))).toBe(false);
  });

  it("treats a row with no figure as unpriced, not implausible", () => {
    expect(isOutOfBandPriceRow(row({ price_gbp: null }))).toBe(false);
    expect(isLivePriceRow(row({ price_gbp: null }))).toBe(true);
  });

  it("keeps an out-of-band row as part of the pub's story", () => {
    expect(isCurrentVenueRow(row({ price_gbp: 1.99 }))).toBe(true);
  });
});

describe("no reader treats an out-of-band figure as a price", () => {
  it("keeps gazetteer pubs on the map and prices them only from an independent observation", () => {
    const rows = datasetRows().filter(({ pub_name }) => pub_name === "The Goose" || pub_name === "The Orange Tree");
    const pubs = groupVenuePrices(rows);
    const goose = defined(pubs.find(({ id }) => id === "venue-1ds06rq"));
    expect(goose.cheapestPrice).toBeNull();
    const orangeTree = defined(pubs.find(({ id }) => id === "venue-snbr0l"));
    expect(orangeTree.cheapestPrice).toBe(6);
    expect(orangeTree.cheapestPint).toBe("Peroni");
  });

  it("prices a pub from its in-band rows alone", () => {
    const [venue] = groupVenuePrices([
      row({ app_price_id: "deal", pint_name: "Bud Light", price_gbp: 1.99 }),
      row({ app_price_id: "pint", pint_name: "Carling", price_gbp: 2.63 }),
    ]);
    expect(defined(venue).cheapestPrice).toBe(2.63);
    expect(defined(venue).cheapestPint).toBe("Carling");
    expect(defined(venue).prices.map((price) => price.app_price_id)).toEqual(["pint"]);
  });

  it("keeps the website, photo and amenities an out-of-band row carries", () => {
    const [venue] = groupVenuePrices([
      row({
        price_gbp: 1.99,
        website: "https://example.com/the-test-arms",
        image_url: "https://example.com/arms.jpg",
        beer_garden: "yes",
      }),
    ]);
    expect(defined(venue).cheapestPrice).toBeNull();
    expect(defined(venue).website).toBe("https://example.com/the-test-arms");
    expect(defined(venue).imageUrl).toBe("https://example.com/arms.jpg");
    expect(defined(venue).amenities.beerGarden).toBe(true);
  });

  it("leaves an out-of-band figure out of /about's numbers", () => {
    const stats = computeAboutStats(
      [
        row({ pub_name: "The Deal House", price_gbp: 1.99 }),
        row({ pub_name: "The Free House", address: "2 Test Street", price_gbp: 4.1 }),
      ],
      { historicPubsCited: 0, citiesCovered: 0 },
    );
    expect(stats.pintPricesObserved).toBe(1);
    expect(stats.cheapestPint).toBe(4.1);
  });
});

describe("a bottle, a can or a half is never a pub's pint price", () => {
  it("keeps a packaged beer and a beer-branded dish out of the pub page's pint list", () => {
    const rows = ["Guinness rarebit on toast", "Guinness 330ml bottle", "Guinness pint"].map((pint_name) => row({ pint_name }));
    expect(pubPintRows(rows).map((pint) => pint.name)).toEqual(["Guinness pint"]);
  });

  it("prints the same one price per beer the map pin reads", () => {
    const read = { scraped_at_values: "2026-11-09T13:07:13+00:00" };
    const rows = [
      row({ ...read, pint_name: "BUD LIGHT", price_gbp: 2.49, has_individual_pub_page_row: false, data_quality_notes: "not_found_on_individual_pub_page_extract" }),
      row({ ...read, pint_name: "BUD LIGHT", price_gbp: 3.45, has_individual_pub_page_row: true }),
    ];
    expect(pubPintRows(rows).map(({ name, price }) => [name, price])).toEqual([["Bud Light", 3.45]]);
    expect(groupVenuePrices(rows)[0]?.cheapestPrice).toBe(3.45);
  });

  it("reads only a pint serving as a pint price", () => {
    expect(isLivePintPriceRow(row({ pint_name: "BOTTLED BEER", price_gbp: 8 }))).toBe(false);
    expect(isLivePintPriceRow(row({ pint_name: "Bottles", price_gbp: 5 }))).toBe(false);
    expect(isLivePintPriceRow(row({ pint_name: "Camden Hells can", price_gbp: 5 }))).toBe(false);
    expect(isLivePintPriceRow(row({ pint_name: "Half of Guinness", price_gbp: 3.2 }))).toBe(false);
    expect(isLivePintPriceRow(row({ pint_name: "Lager", measure: "half", price_gbp: 3.2 }))).toBe(false);
    expect(isLivePintPriceRow(row({ pint_name: "Lager", price_gbp: 1.99 }))).toBe(false);
    expect(isLivePintPriceRow(row({ pint_name: "Other Half Green Diamond", price_gbp: 7 }))).toBe(true);
    expect(isLivePintPriceRow(row({ pint_name: "Lager", measure: "pint", price_gbp: 5 }))).toBe(true);
  });

  it("reads a UK bundle row as a pint by the same rule", () => {
    const bundle = (change: Record<string, unknown>) => ({ category: "beer", priceGbp: 5, drinkLabel: "Camden Hells", ...change });
    expect(isLivePintBundleRow(bundle({ drinkLabel: "Guinness Rarebit on Toast Chilli, Garlic / 660 Kcal" }))).toBe(false);
    expect(isLivePintBundleRow(bundle({ drinkLabel: "Guinness branded pint glass" }))).toBe(false);
    expect(isLivePintBundleRow(bundle({ priceGbp: 2.6, drinkLabel: "~ 1/2 pint Tonic, Slim Tonic, Ginger Ale / Beer" }))).toBe(false);
    expect(isLivePintBundleRow(bundle({ drinkLabel: "Paulaner Lager Helles 4.9% 1/2 Pint" }))).toBe(false);
    expect(isLivePintBundleRow(bundle({ drinkLabel: "Efes (33cl)" }))).toBe(false);
    for (const servingSize of ["half pint", "Half", "bottle", "330ml", "Carafe"]) {
      expect(isLivePintBundleRow(bundle({ servingSize }))).toBe(false);
    }
    expect(isLivePintBundleRow(bundle({ priceGbp: 1.99 }))).toBe(false);
    expect(isLivePintBundleRow(bundle({ category: "soft-drink", drinkLabel: "Coke" }))).toBe(false);
    for (const servingSize of [undefined, "pint", "Pint", "568ml", "568 ml"]) {
      expect(isLivePintBundleRow(bundle({ servingSize }))).toBe(true);
    }
    expect(isLivePintBundleRow(bundle({ drinkLabel: undefined }))).toBe(true);
  });

  it("keeps a bottle row as a price under its own name", () => {
    expect(isLivePriceRow(row({ pint_name: "BOTTLED BEER", price_gbp: 8 }))).toBe(true);
  });

  it("prices a pub's pint from its pints alone", () => {
    const [venue] = groupVenuePrices([
      row({ app_price_id: "bottle", pint_name: "BOTTLED BEER", price_gbp: 4 }),
      row({ app_price_id: "pint", pint_name: "Guinness", price_gbp: 6.2 }),
    ]);
    expect(defined(venue).cheapestPrice).toBe(6.2);
    expect(defined(venue).cheapestPint).toBe("Guinness");
    expect(defined(venue).averagePrice).toBe(6.2);
    expect(defined(venue).prices.map((price) => price.app_price_id)).toEqual(["bottle", "pint"]);
  });

  it("gives a pub with only a bottle row no pint price", () => {
    const [venue] = groupVenuePrices([row({ pint_name: "BOTTLED BEER", price_gbp: 8 })]);
    expect(defined(venue).cheapestPrice).toBeNull();
    expect(defined(venue).cheapestPint).toBe("");
    expect(defined(venue).prices).toHaveLength(1);
  });
});

describe("the published data answers to the band", () => {
  it("keeps every out-of-band row as what the source said", () => {
    const outOfBand = datasetRows().filter(isOutOfBandPriceRow);
    // Seven £1.99 rows and one £13 cocktail filed as a pint, measured on
    // 9 November 2026. A new one is a source problem to look at, not to absorb.
    expect(outOfBand.map((entry) => entry.price_gbp).sort()).toEqual([
      ...Array.from({ length: 7 }, () => 1.99),
      13,
    ]);
  });

  it("gives no venue a cheapest price outside the band", () => {
    for (const venue of groupVenuePrices(datasetRows())) {
      if (venue.cheapestPrice === null) continue;
      expect(venue.cheapestPrice).toBeGreaterThanOrEqual(PINT_PRICE_BAND_GBP.minGbp);
      expect(venue.cheapestPrice).toBeLessThanOrEqual(PINT_PRICE_BAND_GBP.maxGbp);
    }
  });

  it("requires a matching published full pint for every pub pin below the band", () => {
    const slim = JSON.parse(
      readFileSync(join(ROOT, "public", "data", "venues_slim.json"), "utf8"),
    ) as { rows: SlimVenue[] };
    // A bar, restaurant or food pin anchors on a cocktail or a dish, not a pint.
    const outside = slim.rows.filter(
      (pin) =>
        (pin.kind === undefined || pin.kind === "pub") &&
        typeof pin.cheapestPrice === "number" &&
        (pin.cheapestPrice < PINT_PRICE_BAND_GBP.minGbp ||
          pin.cheapestPrice > PINT_PRICE_BAND_GBP.maxGbp),
    );
    const bundle = expandUkPriceBundleRows(JSON.parse(
      readFileSync(join(ROOT, "public", "data", "uk_prices", "rows.json"), "utf8"),
    )) as UkPriceBundleRow[];
    for (const pin of outside) {
      expect(pin.cheapestPrice).toBeGreaterThan(0);
      expect(pin.cheapestPrice).toBeLessThan(PINT_PRICE_BAND_GBP.minGbp);
      expect(pin.bundlePint).toBe(true);
      expect(pin.measure).toBe("pint");
      const fact = bundle.find((row) => row.venueId === pin.id && row.category === "beer" &&
        row.priceGbp === pin.cheapestPrice && row.drinkLabel === pin.cheapestPint &&
        row.publisher === pin.priceSource && row.sourceUrl === pin.fairPint?.[1]);
      expect(fact?.standing).toBe("listed");
      expect(fact?.servingSize).toMatch(/^(?:pint|568\s*ml|(?:1\s*)?pt)$/i);
      expect(isLivePintBundleRow(fact)).toBe(true);
    }
  });

  it("gives no pin a bottle as its pint", () => {
    const slim = JSON.parse(
      readFileSync(join(ROOT, "public", "data", "venues_slim.json"), "utf8"),
    ) as { rows: { name: string; cheapestPint?: string }[] };
    const bottles = slim.rows.filter((pin) => /\bbottle(?:s|d)?\b/i.test(pin.cheapestPint ?? ""));
    expect(bottles.map((pin) => pin.name)).toEqual([]);
  });
});
