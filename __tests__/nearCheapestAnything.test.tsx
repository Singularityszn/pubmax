import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import NearCheapestAnything from "@/components/nearme/NearCheapestAnything";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import {
  cheapestDrinksNearby,
  NEAR_DRINK_SIZE_NOT_STATED,
  nearDrinkMeasureLabel,
  nearGuinnessRows,
  nearPintRows,
  type NearDrinkPoint,
  type NearDrinkRow,
} from "@/lib/nearCheapestAnything";
import {
  buildNearDrinkLanes,
  isCoffeeLabel,
  loadListedAlcoholFreeRows,
} from "@/lib/nearCheapestAnything.server";
import * as landing from "@/lib/pintPriceLandingDataset.server";
import * as updates from "@/lib/priceUpdates.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import * as prices from "@/lib/ukPriceBundle.server";
import type { Venue, VenuePrice } from "@/lib/venues";

// Cheapest anything (launch plan section 3): one chip per drink, each the
// cheapest LISTED one within about 15 minutes, a measure stated or "size not
// stated" and never compared across, and an honest empty answer.

const here = { lat: 51.5074, lng: -0.1278 };

function point(id: string, dLat: number, overrides: Partial<NearDrinkPoint> = {}): NearDrinkPoint {
  return {
    id,
    name: `The ${id}`,
    lat: here.lat + dLat,
    lng: here.lng,
    borough: "Westminster",
    cheapestPrice: 5,
    priceSource: "Pint Prices",
    priceObservedAt: "2026-10-02",
    ...overrides,
  };
}

const near = point("near", 0.002);
const nearer = point("nearer", 0.001);
const far = point("far", 0.02);

describe("cheapestDrinksNearby", () => {
  it("answers the cheapest listed row within the walk, nearer on a tie", () => {
    const rows: NearDrinkRow[] = [
      ["near", 4.2, "2026-10-02", "pub.co.uk", "Espresso", "175ml"],
      ["nearer", 4.2, "2026-10-01", "pub.co.uk", "Americano", "175ml"],
      ["far", 1.5, "2026-10-02", "pub.co.uk", "Espresso", "175ml"],
    ];
    const answers = cheapestDrinksNearby(here.lat, here.lng, [near, nearer, far], rows);
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ id: "nearer", priceGbp: 4.2, drinkLabel: "Americano", publisher: "pub.co.uk" });
  });

  it("gives each measure its own answer and never compares a measured row with one of no stated size", () => {
    const rows: NearDrinkRow[] = [
      ["near", 6.5, "2026-10-02", "pub.co.uk", "Merlot", "175ml"],
      ["nearer", 8.9, "2026-10-02", "pub.co.uk", "Rioja", "250ml"],
      ["near", 3.9, "2026-10-02", "pub.co.uk", "House red", null],
    ];
    const answers = cheapestDrinksNearby(here.lat, here.lng, [near, nearer], rows);
    // A £3.90 row with no stated size does not beat the £6.50 glass: it is a
    // separate answer, printed last, under its own words.
    expect(answers.map((answer) => [answer.measure, answer.priceGbp])).toEqual([
      ["175ml", 6.5],
      ["250ml", 8.9],
      [null, 3.9],
    ]);
    expect(nearDrinkMeasureLabel("175ml")).toBe("175 ml");
    expect(nearDrinkMeasureLabel(null)).toBe(NEAR_DRINK_SIZE_NOT_STATED);
    expect(NEAR_DRINK_SIZE_NOT_STATED).toBe("Size not stated");
  });

  it("answers nothing when no priced row is in the walk", () => {
    expect(cheapestDrinksNearby(here.lat, here.lng, [far], [["far", 2, "2026-10-02", null, "Espresso", null]])).toEqual([]);
    expect(cheapestDrinksNearby(here.lat, here.lng, [near], [])).toEqual([]);
    expect(cheapestDrinksNearby(here.lat, here.lng, [near], [["not-in-index", 2, null, null, "Espresso", null]])).toEqual([]);
  });
});

describe("the pint and Guinness lanes", () => {
  it("reads a pint only where the index names its publisher, whatever its read day", () => {
    const rows = nearPintRows([
      near,
      point("no-source", 0.001, { priceSource: undefined }),
      point("no-day", 0.001, { priceObservedAt: undefined }),
      point("half", 0.001, { anchorLabel: "Half pint house lager" }),
      point("unpriced", 0.001, { cheapestPrice: null }),
    ]);
    expect(rows).toEqual([
      ["near", 5, "2026-10-02", "Pint Prices", null, "pint"],
      ["no-day", 5, null, "Pint Prices", null, "pint"],
    ]);
  });
});

describe("which listed rows a lane holds", () => {
  it("Coffee is a coffee the label names, never a coffee cocktail", () => {
    expect(isCoffeeLabel("Flat white")).toBe(true);
    expect(isCoffeeLabel("Single Espresso")).toBe(true);
    expect(isCoffeeLabel("Espresso Martini")).toBe(false);
    expect(isCoffeeLabel("Limoncello Luxardo")).toBe(false);
    expect(isCoffeeLabel("Croutons, Ceasar Dressing 391 kcal Desserts Affogato")).toBe(false);
  });
});

describe("buildNearDrinkLanes (the server half)", () => {
  const priceRow = {
    pub_name: "The Crown",
    address: "1 High St",
    latitude: 51.5,
    longitude: -0.12,
    pint_name: "Lager",
    price_gbp: 5,
  } as unknown as VenuePrice;
  const venue = {
    id: "venue-crown",
    name: "The Crown",
    kind: "pub",
    prices: [priceRow],
  } as unknown as Venue;

  function bundle(row: Partial<UkPriceBundleRow>): UkPriceBundleRow {
    return {
      venueId: "venue-crown",
      name: "The Crown",
      category: "wine",
      priceGbp: 6,
      lane: "site-harvest",
      standing: "listed",
      sourceUrl: "https://www.thecrown.co.uk/drinks",
      publisher: null,
      observedAt: "2026-10-17T12:00:00.000Z",
      basis: null,
      sampleSize: null,
      ...row,
    };
  }

  it("retries a failed Dry round read instead of keeping missing or partial coverage", async () => {
    const listed = bundle({ category: "alcohol-free", drinkLabel: "Lucky Saint", servingSize: "bottle" });
    try {
      vi.spyOn(landing, "loadPintPriceLandingVenues").mockResolvedValueOnce([]).mockResolvedValue([venue]);
      vi.spyOn(updates, "readAllDrinkPriceUpdates").mockResolvedValueOnce([]).mockResolvedValueOnce(null).mockResolvedValue([]);
      vi.spyOn(prices, "ukPriceBundleRowsByVenue").mockResolvedValue({
        status: "ready", byVenue: new Map([[venue.id, [listed]]]),
      });
      expect(await loadListedAlcoholFreeRows()).toBeNull();
      expect(await loadListedAlcoholFreeRows()).toBeNull();
      expect(await loadListedAlcoholFreeRows()).toEqual([
        [venue.id, 6, "2026-10-17", "thecrown.co.uk", "Lucky Saint", "bottle"],
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("keeps the cheapest listed row per measure, with its publisher, day and stated size", () => {
    const lanes = buildNearDrinkLanes([venue], [], new Map([["venue-crown", [
      bundle({ drinkLabel: "Merlot", priceGbp: 7.5, servingSize: "175ml" }),
      bundle({ drinkLabel: "Shiraz", priceGbp: 6.8, servingSize: "175 ml" }),
      bundle({ drinkLabel: "House white", priceGbp: 5.1 }),
      bundle({ drinkLabel: "House red", priceGbp: 6.2 }),
      bundle({ drinkLabel: "Prosecco", priceGbp: 4 }),
      bundle({ drinkLabel: "Merlot", priceGbp: 3, lane: "estimate", standing: "estimate" }),
    ]]]));
    expect(lanes.wine).toEqual([
      ["venue-crown", 6.8, "2026-10-17", "thecrown.co.uk", "Shiraz", "175ml"],
      ["venue-crown", 5.1, "2026-10-17", "thecrown.co.uk", "House white", null],
      ["venue-crown", 6.2, "2026-10-17", "thecrown.co.uk", "House red", null],
    ]);
  });

  it("never lets an estimate or a demo row into a lane", () => {
    const demo = {
      venueKey: "x",
      drinkName: "Flat white",
      category: "coffee",
      priceGbp: 1,
      source: { label: "Demo", url: "https://example.com", licence: "demo" },
      observedAt: "2026-10-01T00:00:00.000Z",
      lane: "demo",
    } as DrinkPriceUpdate;
    const lanes = buildNearDrinkLanes([venue], [demo], new Map([["venue-crown", [
      bundle({ category: "coffee", drinkLabel: "Flat white", priceGbp: 0.5, lane: "estimate", standing: "estimate" }),
    ]]]));
    expect(lanes.coffee).toEqual([]);
  });

  it("lists a drink once when the reviewed publish and the menu read state the same price", () => {
    const reviewed = {
      venueKey: "the crown|1 high st|51.50000|-0.12000",
      drinkName: "0% Mojito",
      category: "alcohol-free",
      priceGbp: 11,
      source: { label: "The Crown", url: "https://www.thecrown.co.uk/drinks", licence: "Published menu price facts" },
      observedAt: "2026-10-16T12:00:00.000Z",
      lane: "publisher",
    } as DrinkPriceUpdate;
    const unsizedWine = (drinkName: string, priceGbp: number) =>
      ({ ...reviewed, drinkName, category: "wine", priceGbp }) as DrinkPriceUpdate;
    const lanes = buildNearDrinkLanes([venue], [
      reviewed,
      unsizedWine("Xanadu Estate Chardonnay", 31),
      unsizedWine("Malbec", 9.7),
      unsizedWine("Pinot Noir", 30),
    ], new Map([["venue-crown", [
      bundle({ category: "alcohol-free", drinkLabel: "0% Mojito", priceGbp: 11 }),
      bundle({ category: "alcohol-free", drinkLabel: "Lucky Saint", priceGbp: 5.3 }),
      bundle({ category: "alcohol-free", drinkLabel: "Lucky Saint", priceGbp: 6.7 }),
      bundle({ drinkLabel: "Xanadu Estate Chardonnay", priceGbp: 31, servingSize: "bottle" }),
      bundle({ drinkLabel: "Malbec", priceGbp: 9.7, servingSize: "175ml" }),
      bundle({ drinkLabel: "Pinot Noir", priceGbp: 52, servingSize: "bottle" }),
    ]]]));
    expect(lanes["alcohol-free"].map((row) => [row[4], row[1], row[2]])).toEqual([
      ["0% Mojito", 11, "2026-10-17"],
      ["Lucky Saint", 5.3, "2026-10-17"],
      ["Lucky Saint", 6.7, "2026-10-17"],
    ]);
    expect(lanes.wine.map((row) => [row[4], row[1], row[5]])).toEqual([
      ["Malbec", 9.7, "175ml"],
      ["Malbec", 9.7, null],
      ["Pinot Noir", 30, null],
      ["Xanadu Estate Chardonnay", 31, "bottle"],
      ["Pinot Noir", 52, "bottle"],
    ]);
  });
});

describe("the chip row renders", () => {
  const venues = [near, nearer];
  const lanes = {
    wine: [["near", 6.5, "2026-10-02", "pub.co.uk", "Merlot", "175ml"], ["nearer", 3.9, "2026-10-02", "pub.co.uk", "House red", null]] as NearDrinkRow[],
    coffee: [] as NearDrinkRow[],
  };

  it("links the Guinness answer to the governed brand page", () => {
    const html = renderToStaticMarkup(
      <NearCheapestAnything
        centre={here}
        venues={venues}
        lanes={{ ...lanes, guinness: nearGuinnessRows([["near", 5.6, "2026-10-02", "Pint Prices"]]) }}
        initialChip="guinness"
      />,
    );
    expect(html).toContain('href="/drink/guinness"');
    expect(html).toContain("£5.60");
  });
});
