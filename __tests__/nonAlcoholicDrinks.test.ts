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
