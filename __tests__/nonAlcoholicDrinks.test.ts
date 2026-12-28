import { describe, it, expect } from "vitest";

import { isBeerPintBundleRow, isBeerPintPriceRow } from "@/lib/beerPintServing";

describe("an alcohol-free pint price", () => {
  it("never stands as the pub's pint, in either price lane", () => {
    // The White Swan, Covent Garden, carried Lucky Saint as its only listed
    // drink, so the 0.5% lager stood as its £7.05 pint.
    expect(isBeerPintPriceRow({ pint_name: "Lucky Saint", price_gbp: 7.05 })).toBe(false);
    expect(isBeerPintPriceRow({ pint_name: "PUNK IPA ALCOHOL FREE 0.5%", price_gbp: 6 })).toBe(false);
    expect(isBeerPintBundleRow({ category: "beer", drinkLabel: "Lucky Saint", priceGbp: 7.05 })).toBe(false);
    expect(isBeerPintPriceRow({ pint_name: "GUINNESS", price_gbp: 7.05 })).toBe(true);
    expect(isBeerPintBundleRow({ category: "beer", drinkLabel: "Guinness", priceGbp: 7.05 })).toBe(true);
  });
});

it("requires explicit serving evidence for an alcohol-free drink", async () => {
  const { alcoholFreeFormat } = await import("@/lib/ask/menuDiscovery");
  expect(alcoholFreeFormat("Guinness 0.0", "Pint")).toBeNull();
  expect(alcoholFreeFormat("Guinness 0.0", "440ml")).toBeNull();
  expect(alcoholFreeFormat("Guinness 0% Micro Draught", "Pint")).toBe("draught");
  expect(alcoholFreeFormat("Guinness 0.0", "440ml can")).toBe("can");
  expect(alcoholFreeFormat("Heineken 0.0", "330ml bottle")).toBe("bottle");
  expect(alcoholFreeFormat("Guinness 0.0", "Bottle or can")).toBeNull();
  expect(alcoholFreeFormat("Guinness Draught 0.0", "Can")).toBe("can");
});
