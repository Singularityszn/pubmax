import { describe, it, expect } from "vitest";

import { hasNonAlcoholic, isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import { isBeerPintBundleRow, isBeerPintPriceRow } from "@/lib/beerPintServing";

// Names taken from the real pub dataset (public/data/pint_prices_app_dataset.json)
// plus common 0.0 brands, so this locks the detector to what it must catch — and,
// just as important, what it must NOT (a bare "ERDINGER" is the alcoholic beer).
describe("isNonAlcoholicDrink", () => {
  it("flags real non-alcoholic dataset names", () => {
    for (const name of [
      "LUCKY SAINT",
      "Lucky Saint",
      "PUNK IPA ALCOHOL FREE 0.5%",
      "LOST ALCOHOL FREE 0.5%",
      "Nanny State 0.5%",
    ]) {
      expect(isNonAlcoholicDrink(name), name).toBe(true);
    }
  });

  it("flags common 0.0 / AF brands", () => {
    for (const name of [
      "Guinness 0.0",
      "0% Peroni",
      "Heineken 0.0",
      "BECK'S BLUE",
      "Punk AF",
      "Big Drop Pale Ale",
      "Nosecco",
      "Erdinger Alkoholfrei",
    ]) {
      expect(isNonAlcoholicDrink(name), name).toBe(true);
    }
  });

  it("does NOT flag ordinary alcoholic beers (incl. bare Erdinger)", () => {
    for (const name of [
      "ERDINGER",
      "GUINNESS",
      "HEINEKEN",
      "Prosecco",
      "Gin and Nosecco",
      "LANDLORD",
      "NECK OIL",
      "CARLING",
      "LONDON PRIDE",
      "CAMDEN HELLS",
      "Shenanigans Lager 4.0%",
      "",
    ]) {
      expect(isNonAlcoholicDrink(name), name).toBe(false);
    }
  });
});

describe("hasNonAlcoholic", () => {
  it("is true when any drink is non-alcoholic", () => {
    expect(hasNonAlcoholic(["CARLING", "LUCKY SAINT", "GUINNESS"])).toBe(true);
  });
  it("is false for an all-alcoholic list and empty input", () => {
    expect(hasNonAlcoholic(["CARLING", "GUINNESS", "ERDINGER"])).toBe(false);
    expect(hasNonAlcoholic([])).toBe(false);
  });
});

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
