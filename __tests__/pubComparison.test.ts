import { describe, expect, it } from "vitest";
import { comparePubOrders, comparisonCatalogueDrinks, comparisonEvidenceEligible, nearbyDrinkPrices, parsePubComparisonRequest, type PubComparisonEvidence, type PubComparisonVenueInput } from "@/lib/pubComparison";

const order = [{ category: "beer" as const, drinkLabel: "Guinness", serving: "pint", quantity: 2 }];
function evidence(overrides: Partial<PubComparisonEvidence> = {}): PubComparisonEvidence {
  return { category: "beer", drinkLabel: "Guinness", serving: "pint", pricePence: 500, sourceClass: "listed", sourceKind: "directory", sourceUrl: "https://example.com/pub", publisher: "Example", date: "2026-10-01", dateMeaning: "source-read", eligible: true, ...overrides };
}
function venue(id: string, prices: PubComparisonEvidence[]): PubComparisonVenueInput {
  return { id, name: "The Crown", address: `${id} High Street`, borough: "Islington", evidence: prices, mapHref: `/map?sel=${id}` };
}

describe("pub order comparison", () => {
  it("recognises a brewery prefix on Neck Oil without matching a different Beavertown beer", () => {
    const request = { venueIds: ["a", "b", "c"], order: [{ ...order[0]!, drinkLabel: "Neck Oil" }] };
    const result = comparePubOrders(request, [
      venue("a", [evidence({ drinkLabel: "BEVERTOWN NECK OIL" })]),
      venue("b", [evidence({ drinkLabel: "Beavertown Neck Oil" })]),
      venue("c", [evidence({ drinkLabel: "Beavertown Gamma Ray" }), evidence({ drinkLabel: "Neck Oil 0.0" })]),
    ]);
    expect(result.venues.map((pub) => pub.totalPence)).toEqual([1000, 1000, null]);
  });

  it.each([
    ["Madrí", "MADRI", "Madrí 0.0"],
    ["Madrí", "MADRÍ EXCEPCIONAL", "Madri Excepcional 0.0%"],
    ["Madrí", "Madri Excepcional", "Madrí Excepcional Alcohol Free"],
    ["Stella Artois", "STELLA ARTOIS LAGER", "Stella Artois Unfiltered"],
    ["Guinness", "Guinness Draught", "Guinness Foreign Extra Stout"],
    ["Camden Hells", "Camden Hells Lager", "Camden Pale Ale"],
    ["Estrella", "Estrella Damm", "Estrella Galicia"],
    ["Kronenbourg", "1664 Bière", "1664 Blanc"],
    ["Peroni", "Peroni Nastro Azzurro", "Peroni GF"],
  ])("compares only the reviewed pint spelling for %s", (drinkLabel, listed, other) => {
    const request = { venueIds: ["a", "b", "c"], order: [{ ...order[0]!, drinkLabel }] };
    const result = comparePubOrders(request, [
      venue("a", [evidence({ drinkLabel: listed })]),
      venue("b", [evidence({ drinkLabel: other })]),
      venue("c", [evidence({ drinkLabel: listed, serving: "half" })]),
    ]);
    expect(result.venues.map((pub) => pub.totalPence)).toEqual([1000, null, null]);
  });

  it("uses a chosen second drink only for missing prices of the same category and size", () => {
    const line = { ...order[0]!, alternativeLabel: "Amstel" };
    const request = { order: [line], venueIds: ["one", "two", "three"] };
    expect(parsePubComparisonRequest(request)).toEqual(request);
    for (const alternativeLabel of ["", "   guinness", "<lager>", 25, "x".repeat(161)]) {
      expect(parsePubComparisonRequest({ ...request, order: [{ ...line, alternativeLabel }] })).toBeNull();
    }
    const second = evidence({ drinkLabel: "Amstel", pricePence: 400 });
    const pubs = [
      venue("one", [second, evidence()]),
      venue("two", [second]),
      venue("three", [{ ...second, serving: "half" }, { ...second, category: "alcohol-free" }]),
    ];
    const result = comparePubOrders(request, pubs);
    expect(result.venues.map((pub) => pub.totalPence)).toEqual([1000, 800, null]);
    expect(result.venues[1]?.items[0]).toMatchObject({ requested: line, evidence: second, substituted: true });
    expect(comparePubOrders({ ...request, order }, pubs).venues[1]?.totalPence).toBeNull();
    expect(comparePubOrders(request, pubs.map((pub) => ({ ...pub, readUnavailable: true }))).venues[1]?.totalPence).toBeNull();
  });
});

describe("comparison request", () => {
  it("refuses a fourth pub and private origin coordinates", () => {
    expect(parsePubComparisonRequest({ venueIds: ["a", "b", "c", "d"], order })).toBeNull();
    expect(parsePubComparisonRequest({ venueIds: ["a"], order, origin: { lat: 51, lng: 0 } })).toBeNull();
  });
});

describe("comparison evidence", () => {
  it("keeps unknown prices out of the complete order while showing the known subtotal", () => {
    const request = { venueIds: ["a"], order: [...order, { category: "alcohol-free" as const, drinkLabel: "Guinness 0.0", serving: "440 ml can", quantity: 1 }] };
    const result = comparePubOrders(request, [venue("a", [evidence()])]);
    expect(result.venues[0]?.knownSubtotalPence).toBe(1000);
    expect(result.venues[0]?.totalPence).toBeNull();
    expect(result.venues[0]?.items[1]?.evidence).toBeNull();
  });

  it.each([
    { sourceUrl: null },
    { sourceUrl: "javascript:alert(1)" },
    { sourceUrl: "https://user:secret@example.com/menu" },
  ])("preserves incomplete evidence without giving it a complete total: %j", (changes) => {
    const result = comparePubOrders({ venueIds: ["a"], order }, [venue("a", [evidence(changes)])]);
    expect(result.venues[0]?.totalPence).toBeNull();
    expect(result.venues[0]?.items[0]?.evidence?.eligible).toBe(false);
  });

  it.each([
    ["beer", "House lager"],
    ["beer", "Ale & Bitter"],
    ["beer", "Pale Ale & IPA"],
    ["beer", "Pint of IPA"],
    ["beer", "Guest ale"],
    ["wine", "House red"],
    ["gin", "Gin"],
  ] as const)(
    "does not compare two unnamed %s listings for %s", (category, drinkLabel) => {
      const serving = category === "beer" ? "pint" : "175ml";
      const row = evidence({ category, drinkLabel, serving });
      const pubs = [venue("fixture-a", [row]), venue("fixture-b", [row])];
      expect(comparisonCatalogueDrinks(pubs)).toEqual([]);
      const line = { category, drinkLabel, serving, quantity: 1 };
      expect(comparePubOrders({ venueIds: pubs.map((pub) => pub.id), order: [line] }, pubs).completeVenueCount).toBe(0);
    },
  );

  it("uses the newest eligible listing without presenting its read date as today's price", () => {
    const result = comparePubOrders({ venueIds: ["a"], order }, [venue("a", [evidence({ pricePence: 400, date: "2026-09-01" }), evidence({ pricePence: 550, date: "2026-10-01" })])]);
    expect(result.venues[0]?.totalPence).toBe(1100);
    expect(result.venues[0]?.items[0]?.evidence?.dateMeaning).toBe("source-read");
    expect(result.venues[0]?.items[0]?.evidence?.date).toBe("2026-10-01");
  });

  it("keeps named espresso shots and half pints separate from other drinks and sizes", () => {
    const single = { category: "coffee" as const, drinkLabel: "SINGLE ESPRESSO", serving: "Cup", quantity: 2 };
    const double = { ...single, drinkLabel: "DOUBLE ESPRESSO" };
    const half = { category: "soft-drink" as const, drinkLabel: "LEMONADE", serving: "1/2 Pint", quantity: 2 };
    const pint = { ...half, serving: "Pint" };
    const other = venue("other", [
      evidence({ ...double, pricePence: 285 }), evidence({ ...pint, pricePence: 460 }),
      evidence({ ...half, drinkLabel: "Schweppes Lemonade" }),
    ]);
    const menu = venue("menu", [
      evidence({ ...single, pricePence: 245 }), evidence({ ...half, pricePence: 235 }),
      evidence({ ...single, drinkLabel: "Espresso" }), evidence({ ...single, drinkLabel: "Latte" }),
      evidence({ ...single, serving: "double espresso" }), evidence({ ...half, serving: "Glass" }),
    ]);
    expect(comparisonCatalogueDrinks([menu]).map(({ serving }) => serving)).toEqual(["Cup", "1/2 Pint"]);
    const request = { venueIds: ["menu", "other"], order: [single, half] };
    const result = comparePubOrders(request, [menu, other]);
    expect(result.venues.map((pub) => pub.totalPence)).toEqual([960, null]);
    expect(result.venues[1]?.knownSubtotalPence).toBe(0);
    const larger = comparePubOrders({ ...request, order: [double, pint] }, [menu, other]);
    expect(larger.venues.map((pub) => pub.totalPence)).toEqual([null, 1490]);
    expect(parsePubComparisonRequest({ ...request, order: [half, { ...half, serving: "half pint" }] })).toBeNull();
    expect(parsePubComparisonRequest({ ...request, order: [single, { ...single, serving: "single espresso" }] })).toBeNull();
  });
});

it("does not admit navigation, strength or non-beer labels as beer pints", () => {
  for (const drinkLabel of ["Tanqueray Flor di Sevilla 0.0%", "Drinks Menu Beer", "£ 163.85 Price range:", "3.4%", "4%", "4.6%", "5%", "/", "Now", "Copenhagen , Denmark", "E5 8EE MOYLETT'S ☘ LOWER CLAPTON ☘", "FRIENDLY ☘ OPEN 7 DAYS A WEEK ☘ ↓ SEE WHAT'S ON ↓ ☘ MOYLETT'S ☘ LOWER CLAPTON ☘", "Moylett's Blog MOYLETT'S ☘ LOWER CLAPTON ☘"]) {
    expect(comparisonEvidenceEligible(evidence({ drinkLabel, serving: null })), drinkLabel).toBe(false);
  }
});

describe("what nearby pubs list for a pub's own drinks", () => {
  it("counts the same drink in the same serving only, leaves out prices with no listed source, and hides fewer than three pubs", () => {
    const pubs = [
      venue("a", [evidence({ pricePence: 620 }), evidence({ serving: "half", pricePence: 330 })]),
      venue("b", [evidence({ drinkLabel: "Guinness Draught", pricePence: 700 }), evidence({ drinkLabel: "Guinness 0.0", pricePence: 450 })]),
      venue("c", [evidence({ pricePence: 650 }), evidence({ drinkLabel: "Camden Hells", pricePence: 720 })]),
      venue("d", [evidence({ pricePence: 580 }), evidence({ drinkLabel: "Camden Hells", pricePence: 690 })]),
      venue("e", [evidence({ pricePence: 100, sourceUrl: null }), evidence({ drinkLabel: "Camden Hells", serving: "330ml bottle", pricePence: 100 })]),
    ];
    expect(nearbyDrinkPrices(["Guinness, pint", "Guinness, half", "Camden Hells, pint", "Negroni, single drink", "Guinness"], pubs)).toEqual([
      { field: "Guinness, pint", pubs: 4, middlePence: 635 },
    ]);
    expect(nearbyDrinkPrices(["Guinness, pint"], pubs.slice(0, 3))).toEqual([{ field: "Guinness, pint", pubs: 3, middlePence: 650 }]);
    expect(nearbyDrinkPrices(["Guinness, pint"], pubs.slice(0, 2))).toEqual([]);
  });
});
