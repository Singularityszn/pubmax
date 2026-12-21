import { describe, expect, it } from "vitest";
import { comparePubOrders, comparisonCatalogueDrinks, comparisonEvidenceEligible, parsePubComparisonRequest, type PubComparisonEvidence, type PubComparisonVenueInput } from "@/lib/pubComparison";

const order = [{ category: "beer" as const, drinkLabel: "Guinness", serving: "pint", quantity: 2 }];
function evidence(overrides: Partial<PubComparisonEvidence> = {}): PubComparisonEvidence {
  return { category: "beer", drinkLabel: "Guinness", serving: "pint", pricePence: 500, sourceClass: "listed", sourceKind: "directory", sourceUrl: "https://example.com/pub", publisher: "Example", date: "2026-10-01", dateMeaning: "source-read", eligible: true, ...overrides };
}
function venue(id: string, prices: PubComparisonEvidence[]): PubComparisonVenueInput {
  return { id, name: "The Crown", address: `${id} High Street`, borough: "Islington", evidence: prices, mapHref: `/map?sel=${id}` };
}

describe("pub order comparison", () => {
  it("compares both Abbot Ale labels without changing the evidence or merging other beers", () => {
    const short = evidence({ drinkLabel: "Abbot Ale", pricePence: 540 });
    const full = evidence({ drinkLabel: "Greene King Abbot Ale", pricePence: 299 });
    const pubs = [venue("two", [short]), venue("william", [full]), venue("other", [
      { ...full, serving: "half" },
      { ...full, category: "alcohol-free" },
      { ...full, drinkLabel: "Greene King Abbot Reserve" },
    ])];
    const line = { ...order[0]!, quantity: 1, drinkLabel: short.drinkLabel };
    const second = { ...line, drinkLabel: full.drinkLabel };
    const venueIds = pubs.map((pub) => pub.id);
    for (const choice of [line, second]) {
      const result = comparePubOrders({ venueIds, order: [choice] }, pubs);
      expect(result.venues.map((pub) => pub.totalPence)).toEqual([540, 299, null]);
      expect(result.venues[1]?.items[0]?.evidence).toEqual(full);
    }
    expect(comparisonCatalogueDrinks(pubs.slice(0, 2))).toHaveLength(1);
    expect(parsePubComparisonRequest({ venueIds, order: [line, second] })).toBeNull();
    expect(parsePubComparisonRequest({ venueIds, order: [{ ...line, alternativeLabel: full.drinkLabel }] })).toBeNull();
    const other = venue("other", [evidence({ drinkLabel: "Greene King IPA" })]);
    expect(comparePubOrders({ venueIds: ["other"], order: [{ ...line, drinkLabel: "IPA" }] }, [other]).completeVenueCount).toBe(0);
  });

  it("compares the Dublin-labelled Guinness pint without merging other products or sizes", () => {
    const dublin = evidence({ drinkLabel: "Guinness, Dublin", pricePence: 730 });
    const plain = evidence({ pricePence: 700 });
    const pubs = [venue("hart", [dublin]), venue("row", [plain]), venue("other", [
      { ...dublin, serving: "half" }, { ...plain, serving: "440ml" }, { ...dublin, category: "alcohol-free" },
      evidence({ drinkLabel: "Guinness 0.0" }), evidence({ drinkLabel: "Guinness Foreign Extra Stout" }),
      evidence({ drinkLabel: "Guinness, Cork" }),
    ])];
    const venueIds = pubs.map(pub => pub.id);
    const items = [plain, dublin].map(({ drinkLabel }) => ({ ...order[0]!, quantity: 1, drinkLabel }));
    for (const line of items) {
      const result = comparePubOrders({ venueIds, order: [line] }, pubs);
      expect(result.venues.map(pub => pub.totalPence)).toEqual([730, 700, null]);
      expect(result.venues[0]?.items[0]?.evidence).toEqual(dublin);
      expect(result.venues[1]?.items[0]?.evidence).toEqual(plain);
    }
    expect(comparisonCatalogueDrinks(pubs.slice(0, 2))).toHaveLength(1);
    expect(parsePubComparisonRequest({ venueIds, order: items })).toBeNull();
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
  it("keeps inferred pints out of exact orders and accepts stated pint sizes", () => {
    const rows = [null, "", "unknown", "Draught", "On tap", "House Cask", "half", "568 ml", "pt", "pint"];
    const pubs = rows.map((serving, i) => venue(String(i), [evidence({ serving })]));
    expect(comparisonCatalogueDrinks(pubs).map((drink) => drink.serving)).toEqual(["half", "pint"]);
    const result = comparePubOrders({ venueIds: pubs.map((pub) => pub.id), order }, pubs);
    expect(result.venues.map((pub) => pub.totalPence)).toEqual([null, null, null, null, null, null, null, 1000, 1000, 1000]);
    expect(result.venues[7]?.items[0]?.evidence?.serving).toBe("568 ml");
    expect(parsePubComparisonRequest({ venueIds: ["a"], order: [...order, { ...order[0]!, serving: "568 ml" }] })).toBeNull();
    for (const [drinkLabel, serving] of [["Guinness bottle", "pint"], ["Guinness 12oz", null], ["Guinness 12 fl oz", "unknown"], ["2 pints Guinness", null],
      ["Guinness 12-oz", null], ["Guinness 12 ounces", null], ["Guinness two pints", null], ["Guinness 2-pint jug", null], ["Guinness 2 x 568ml", null], ["Guinness 330 millilitres", null], ["Guinness half litre", null], ["Guinness ½pt", null], ["Guinness 2/3pt", null], ["IPA 2/3rds", null], ["IPA 1x330ml", null], ["Lager 2x pint", null], ["Lager 1.5 pint", null], ["Lager 568ml x 2", null], ["IPA 330mls", null], ["IPA btl", null], ["IPA half 4.5%", null], ["Guinness 2pt", null], ["Guinness (flight)", null], ["Guinness tin", null]] as const) {
      expect(comparisonEvidenceEligible(evidence({ drinkLabel, serving })), drinkLabel).toBe(false);
    }
    for (const drinkLabel of ["Guinness 20oz", "Guinness 1 pint", "Guinness 1pt", "Guinness pt", "IPA 1 x 568ml", "Kronenbourg 1664 pint", "Wadworth 6X pint", "Wadworth 6x pint", "Guinness 568ml"]) {
      expect(comparisonEvidenceEligible(evidence({ drinkLabel, serving: null })), drinkLabel).toBe(true);
    }
    for (const drinkLabel of ["Tin Man", "Other Half Green Diamond", "Session IPA, 4.0%, Two by Two"]) {
      expect(comparisonEvidenceEligible(evidence({ drinkLabel, serving: null })), drinkLabel).toBe(false);
      expect(comparisonEvidenceEligible(evidence({ drinkLabel, serving: "pint" })), drinkLabel).toBe(true);
    }
    const bottle = [{ ...order[0]!, drinkLabel: "Guinness bottle" }];
    expect(comparePubOrders({ venueIds: ["e"], order: bottle }, [venue("e", [evidence({ drinkLabel: "Guinness bottle" })])]).venues[0]?.totalPence).toBeNull();
    expect(comparisonCatalogueDrinks([venue("c", [
      evidence({ serving: null, drinkLabel: "Guinness half" }),
      evidence({ serving: null, category: "wine", drinkLabel: "Merlot" }),
    ])])).toEqual([]);
  });
  it("does not compare a coffee filed as a pint of beer", () => {
    const drinkLabel = "BELFAST COFFEE Bán Poitín, Cold Brew Coffee, Cream, Demerara, Nutmeg";
    const request = { venueIds: ["a"], order: [{ ...order[0]!, drinkLabel }] };
    expect(comparePubOrders(request, [venue("a", [evidence({ drinkLabel })])]).venues[0]?.totalPence).toBeNull();
  });
  it("totals the requested serving at each exact branch without ranking incomplete orders", () => {
    const result = comparePubOrders({ venueIds: ["a", "b"], order }, [venue("a", [evidence()]), venue("b", [evidence({ serving: "half", pricePence: 280 })])]);
    expect(result.venues[0]?.totalPence).toBe(1000);
    expect(result.venues[1]?.totalPence).toBeNull();
    expect(result.venues[1]?.items[0]?.reason).toBe("Serving size does not match.");
    expect(result.completeVenueCount).toBe(1);
  });
});

describe("comparison request", () => {
  it("accepts offered menu names without truncating their drink identity", () => {
    const drinkLabel = "Tropical alcohol-free botanical spritz with pineapple, rosemary and orange served over ice";
    const choices = comparisonCatalogueDrinks([venue("a", [evidence({ drinkLabel, category: "alcohol-free", serving: "250ml" })])]);
    expect(choices).toHaveLength(1);
    expect(parsePubComparisonRequest({ venueIds: ["a"], order: [{ category: "alcohol-free", drinkLabel: choices[0]?.drinkLabel, serving: "250ml", quantity: 1 }] })?.order[0]?.drinkLabel).toBe(drinkLabel);
  });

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

  it("does not replace the requested brand or alcohol-free drink", () => {
    const rows = [evidence({ drinkLabel: "Guinness 0.0", category: "alcohol-free" }), evidence({ drinkLabel: "Murphy's" })];
    expect(comparePubOrders({ venueIds: ["a"], order }, [venue("a", rows)]).completeVenueCount).toBe(0);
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

  it.each([null, "invalid", "2999-01-01"])("keeps a price with uncertain date %s", (date) => {
    const result = comparePubOrders({ venueIds: ["a"], order }, [venue("a", [evidence({ date })])]);
    expect(result.venues[0]?.totalPence).toBe(1000);
  });

  it.each([null, "invalid", "2999-01-01"])("prefers a valid observation over %s", (date) => {
    const result = comparePubOrders({ venueIds: ["a"], order }, [venue("a", [
      evidence({ pricePence: 500, date }), evidence({ pricePence: 800, date: "2020-01-01" }),
    ])]);
    expect(result.venues[0]?.totalPence).toBe(1600);
  });

  it("gives old evidence a complete total", () => {
    const result = comparePubOrders({ venueIds: ["a"], order }, [venue("a", [evidence({ date: "2024-01-01" })])]);
    expect(result.venues[0]?.totalPence).not.toBeNull();
    expect(result.venues[0]?.items[0]?.evidence?.eligible).toBe(true);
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

  it("does not equate unspecified bottles", () => {
    const request = { venueIds: ["a"], order: [{ category: "beer" as const, drinkLabel: "Guinness", serving: "bottle", quantity: 1 }] };
    const result = comparePubOrders(request, [venue("a", [evidence({ serving: "bottle" })])]);
    expect(result.venues[0]?.totalPence).toBeNull();
  });

  it("totals explicitly recorded coffee, soft-drink and alcohol-free servings", () => {
    const request = { venueIds: ["a"], order: [
      { category: "coffee" as const, drinkLabel: "Espresso", serving: "single espresso", quantity: 1 },
      { category: "soft-drink" as const, drinkLabel: "Coca-Cola", serving: "330ml can", quantity: 2 },
      { category: "alcohol-free" as const, drinkLabel: "Guinness 0.0", serving: "440ml can", quantity: 1 },
    ] };
    const prices = request.order.map((line, index) => evidence({ ...line, pricePence: index === 0 ? 250 : index === 1 ? 300 : 450 }));
    expect(comparePubOrders(request, [venue("a", prices)]).venues[0]?.totalPence).toBe(1300);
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

  it.each([
    ["beer", "Fixture Moon Ale", "half", "half pint", "pint"],
    ["alcohol-free", "Fixture Zero", "330 ml can", "330ml can", "330ml bottle"],
    ["wine", "Fixture Red", "175 ml glass", "175ml glass", "250 ml glass"],
    ["gin", "Fixture Gin", "25 ml", "25ml", "50ml"],
    ["cocktail", "Fixture Gin and Tonic", "150 ml", "150ml", "200ml"],
    ["soft-drink", "Fixture Tonic", "200 ml bottle", "200ml bottle", "200 ml can"],
    ["soft-drink", "Lemonade", "1/2 Pint", "½ pint", "pint"],
  ] as const)("matches equivalent %s servings and keeps different servings unknown", (category, drinkLabel, a, b, different) => {
    const line = { category, drinkLabel, serving: a, quantity: 1 };
    const pubs = [a, b, different].map((serving, index) => venue(String(index), [
      evidence({ category, drinkLabel, serving, pricePence: 321 + index }),
    ]));
    expect(comparisonCatalogueDrinks(pubs)).toHaveLength(2);
    const result = comparePubOrders({ venueIds: pubs.map((pub) => pub.id), order: [line] }, pubs);
    expect(result.venues.map((pub) => pub.totalPence)).toEqual([321, 322, null]);
  });

  it("preserves input order for pubs with equal names", () => {
    const result = comparePubOrders({ venueIds: ["b", "a"], order }, [venue("a", [evidence()]), venue("b", [evidence({ pricePence: 700 })])]);
    expect(result.venues.map((row) => row.address)).toEqual(["b High Street", "a High Street"]);
    expect(result.venues.map((row) => row.totalPence)).toEqual([1400, 1000]);
  });
});

describe("request bounds", () => {
  it.each([0, -1, 13, 1.5, "2", null])("refuses invalid quantity %j", (quantity) => {
    expect(parsePubComparisonRequest({ venueIds: ["a"], order: [{ ...order[0], quantity }] })).toBeNull();
  });
  it("refuses duplicate pubs, duplicate lines and unsupported hard requirements", () => {
    expect(parsePubComparisonRequest({ venueIds: ["a", "a"], order })).toBeNull();
    expect(parsePubComparisonRequest({ venueIds: ["a"], order: [...order, ...order] })).toBeNull();
    expect(parsePubComparisonRequest({ venueIds: ["a"], order, accessibility: "step-free" })).toBeNull();
  });
});

it("does not admit navigation, strength or non-beer labels as beer pints", () => {
  for (const drinkLabel of ["Tanqueray Flor di Sevilla 0.0%", "Drinks Menu Beer", "£ 163.85 Price range:", "3.4%", "4%", "4.6%", "5%", "/", "Now", "Copenhagen , Denmark", "E5 8EE MOYLETT'S ☘ LOWER CLAPTON ☘", "FRIENDLY ☘ OPEN 7 DAYS A WEEK ☘ ↓ SEE WHAT'S ON ↓ ☘ MOYLETT'S ☘ LOWER CLAPTON ☘", "Moylett's Blog MOYLETT'S ☘ LOWER CLAPTON ☘"]) {
    expect(comparisonEvidenceEligible(evidence({ drinkLabel, serving: null })), drinkLabel).toBe(false);
  }
});
