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

  it.each([undefined, null, "", "2026-02-30", "2026-01", "2999-01-01", "2016-01-01"])("keeps a sourced pint whatever its date: %s", (priceObservedAt) => {
    const dated = { ...pint, priceObservedAt };
    expect(comparablePint(dated)).toBe(5);
  });

  it.each(["BOTTLED BEER", "Lager bottle", "330ml Lager", "Lager 50 cl", "Lager 0.5l", "Half pint lager", "Half-pint lager", "half_pint lager", "Half–pint lager", "2 halves of stout", "Lager half", "1/2 Lager", "Lager ⅔", "Third of lager", "Small pint"])("refuses an explicit non-pint serving: %s", (cheapestPint) => {
    expect(comparablePint({ ...pint, cheapestPint })).toBeNull();
  });

  it.each([undefined, "", "Lager", "Other Half Green Diamond", "Half Moon IPA", "Small Beer Lager", "Third Wheel Bitter", "Lager 568 ml", "Lager 0.568l"])("keeps the legacy pint contract for %s", (cheapestPint) => {
    expect(comparablePint({ ...pint, cheapestPint })).toBe(5);
  });
});
