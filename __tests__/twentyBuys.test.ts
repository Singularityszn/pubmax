import { describe, expect, it } from "vitest";

import { twentyBuysCount, twentyBuysLabel, twentyBuysUnits } from "@/lib/twentyBuys";

describe("twentyBuysCount", () => {
  it("counts whole drinks £20 buys, in pence so a float never drops one", () => {
    expect(twentyBuysCount(4)).toBe(5);
    expect(twentyBuysCount(5)).toBe(4);
    expect(twentyBuysCount(6.3)).toBe(3);
    expect(twentyBuysCount(6.67)).toBe(2);
    expect(twentyBuysCount(2.5)).toBe(8);
    expect(twentyBuysCount(20)).toBe(1);
  });

  it("buys nothing it cannot pay for, and says nothing without a price", () => {
    expect(twentyBuysCount(21)).toBe(0);
    expect(twentyBuysCount(0)).toBeNull();
    expect(twentyBuysCount(Number.NaN)).toBeNull();
    expect(twentyBuysCount(null)).toBeNull();
  });
});

describe("twentyBuysLabel", () => {
  it("names the unit of the map's drink, one and many", () => {
    expect(twentyBuysUnits("beer")).toEqual(["pint", "pints"]);
    expect(twentyBuysUnits("wine")).toEqual(["glass", "glasses"]);
    expect(twentyBuysLabel(6, "beer")).toBe("6 pints");
    expect(twentyBuysLabel(1, "beer")).toBe("1 pint");
    expect(twentyBuysLabel(4, "wine")).toBe("4 glasses");
  });
});
