import { describe, expect, it } from "vitest";

import { drinkComparePair, drinkCompareRows, type DrinkCompareRow } from "@/lib/mapDrinkCompare";
import type { CoffeePilotListRow } from "@/lib/coffeePilot";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { Venue } from "@/lib/venues";

const row = (id: string, priceGbp: number, distanceKm: number, serving: string | null = "Pint"): DrinkCompareRow =>
  ({ id, name: id, priceGbp, distanceKm, serving });

const pub = (id: string, over: Partial<Venue> = {}) =>
  ({ id, name: id, latitude: 51.5, longitude: -0.1, prices: [], kind: "pub", ...over }) as Venue;

const read = (venues: Venue[], lensPrices: ReadonlyMap<string, MapLensPrice> | null = null, maxPence: number | null = null) =>
  drinkCompareRows({ venues, origin: [-0.1, 51.5], lensPrices, signals: null, zoneIndex: null, maxPence, pintLabel: "Pint" }).map(({ id, priceGbp }) => [id, priceGbp]);

describe("the pubs a phone map compares", () => {
  it("never compares a pub that has no recorded price", () => {
    const priced = pub("priced", { cheapestPrice: 6, cheapestPint: "Guinness", measure: "pint", priceSource: "A menu" });
    expect(read([priced, pub("estimate", { cheapestPrice: null as never, zone: 1 })])).toEqual([["priced", 6]]);
  });

  it("compares and limits a named beer on its own price, not the pub's cheapest pint", () => {
    const venues = [pub("a", { cheapestPrice: 4, cheapestPint: "Carling", measure: "pint", priceSource: "A menu" }), pub("b")];
    const prices = new Map(venues.map(({ id }, index) => [id, {
      venueId: id, category: "beer", categoryLabel: "Guinness", priceGbp: index ? 6.2 : 7, source: "listed-menu",
    } satisfies MapLensPrice]));
    expect(read(venues, prices)).toEqual([["a", 7], ["b", 6.2]]);
    expect(read(venues, prices, 650)).toEqual([["b", 6.2]]);
  });

  it("compares a cafe with a pub on a coffee map, and keeps to the limit", () => {
    const flatWhite = { venueId: "a", category: "coffee", categoryLabel: "Coffee", drinkLabel: "Flat White", servingSize: null, priceGbp: 4, source: "listed-menu" } satisfies MapLensPrice;
    const cafe = { id: "cafe", name: "cafe", lng: -0.11, lat: 51.5, priceGbp: 3.5, drink: "Flat white" } as const;
    const coffee = (cafes: CoffeePilotListRow[], maxPence: number | null) => drinkCompareRows({ venues: [pub("a")], cafes, origin: [-0.1, 51.5],
      lensPrices: new Map([["a", flatWhite]]), signals: null, zoneIndex: null, maxPence, pintLabel: "Pint" });
    expect(drinkComparePair(coffee([cafe], null), "nearest").map(({ id, note }) => [id, note])).toEqual([["a", "Closest"], ["cafe", "£0.50 less"]]);
    expect(drinkComparePair(coffee([{ ...cafe, drink: "Latte" }], null), "nearest")[1]?.note).toBe("Lowest price");
    expect(coffee([cafe], 350).map(({ id }) => id)).toEqual(["cafe"]);
  });

  it("puts the chosen order first and claims a saving only for the same serving", () => {
    const notes = (rows: DrinkCompareRow[], sort: "nearest" | "cheapest") => drinkComparePair(rows, sort).map(({ id, note }) => [id, note]);
    expect(notes([row("near", 7, 0.1), row("low", 5.45, 0.9)], "nearest")).toEqual([["near", "Closest"], ["low", "£1.55 less"]]);
    expect(notes([row("near", 7, 0.1), row("low", 5.45, 0.9)], "cheapest")).toEqual([["low", "£1.55 less"], ["near", "Closest"]]);
    expect(notes([row("near", 9, 0.1, "Rioja, 250ml"), row("low", 5, 0.9, "Rioja, 125ml")], "nearest")[1]).toEqual(["low", "Lowest price"]);
    expect(notes([row("both", 5, 0.1), row("far", 5, 0.9)], "nearest")).toEqual([["both", "Closest and lowest"]]);
  });
});
