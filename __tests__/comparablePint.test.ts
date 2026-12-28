import { describe, expect, it } from "vitest";

import { comparablePint } from "@/lib/comparablePint.mjs";

describe("comparable pint evidence", () => {
  const pint = { cheapestPrice: 5, priceSource: "Pub menu", priceObservedAt: "2026-01-01" };

  it("accepts a sourced pint and refuses incomplete or non-pint evidence", () => {
    expect(comparablePint(pint)).toBe(5);
    for (const change of [
      { anchorLabel: "Half pint house lager" },
      { priceSource: "" },
      { measure: "half" },
      { cheapestPrice: 0 },
    ]) {
      expect(comparablePint({ ...pint, ...change })).toBeNull();
    }
  });

  it.each(["BOTTLED BEER", "Lager bottle", "330ml Lager", "Lager 50 cl", "Lager 0.5l", "Half pint lager", "Half-pint lager", "half_pint lager", "Half–pint lager", "2 halves of stout", "Lager half", "1/2 Lager", "Lager ⅔", "Third of lager", "Small pint"])("refuses an explicit non-pint serving: %s", (cheapestPint) => {
    expect(comparablePint({ ...pint, cheapestPint })).toBeNull();
  });
});

it.each(["Ossett Lab Rat: Fizzy Cherry Cola Bottle", "Crafty Devil Puns Brings Cans"])(
  "requires an explicit pint for the keg beer named %s", (cheapestPint) => {
    const price = { cheapestPrice: 6.30, priceSource: "Tap board", cheapestPint };
    expect(comparablePint({ ...price, measure: "pint" })).toBe(6.30);
    expect(comparablePint(price)).toBeNull();
    expect(comparablePint({ ...price, measure: "bottle" })).toBeNull();
    expect(comparablePint({ ...price, cheapestPint: cheapestPint + " 330ml", measure: "pint" })).toBeNull();
  },
);
