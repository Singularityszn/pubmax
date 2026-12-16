import { describe, expect, it } from "vitest";

import {
  bundleDrinkFieldsFromPrintedName,
  listingBundleDrinkFields,
  normalizeUkPriceBundleDrinkLabel,
  UK_PRICE_BUNDLE_DRINK_LABEL_MAX,
} from "@/lib/bundleDrinkFields";

describe("normalizeUkPriceBundleDrinkLabel", () => {
  it("trims and caps length", () => {
    expect(normalizeUkPriceBundleDrinkLabel("  Diet Coke  ")).toBe("Diet Coke");
    const long = "x".repeat(UK_PRICE_BUNDLE_DRINK_LABEL_MAX + 10);
    expect(normalizeUkPriceBundleDrinkLabel(long)?.length).toBe(UK_PRICE_BUNDLE_DRINK_LABEL_MAX);
  });

  it("drops the separator a 'Name - £5' line leaves after its name", () => {
    expect(normalizeUkPriceBundleDrinkLabel("Guinness -")).toBe("Guinness");
    expect(normalizeUkPriceBundleDrinkLabel("FIDO-")).toBe("FIDO");
    expect(normalizeUkPriceBundleDrinkLabel("Coca-Cola")).toBe("Coca-Cola");
    expect(normalizeUkPriceBundleDrinkLabel(" - ")).toBeNull();
  });

  it("keeps the shilling mark in a Scottish beer name", () => {
    expect(normalizeUkPriceBundleDrinkLabel(" Tennents 80/- ")).toBe("Tennents 80/-");
    expect(normalizeUkPriceBundleDrinkLabel("Heavy 70/- -")).toBe("Heavy 70/-");
    expect(normalizeUkPriceBundleDrinkLabel("Beer /-")).toBe("Beer /");
  });

  it("returns null for empty input", () => {
    expect(normalizeUkPriceBundleDrinkLabel("")).toBeNull();
    expect(normalizeUkPriceBundleDrinkLabel(null)).toBeNull();
  });
});

describe("bundleDrinkFieldsFromPrintedName", () => {
  it("classifies soft-drink launch names", () => {
    expect(bundleDrinkFieldsFromPrintedName("Pepsi Max", "soft-drink")).toEqual({
      drinkLabel: "Pepsi Max",
      drinkSubtype: "soft-drink-pepsi-max",
    });
    expect(bundleDrinkFieldsFromPrintedName("Coke Zero", "soft-drink")).toEqual({
      drinkLabel: "Coke Zero",
      drinkSubtype: "soft-drink-coke-zero",
    });
    expect(bundleDrinkFieldsFromPrintedName("Still water 500ml", "soft-drink")).toMatchObject({
      drinkSubtype: "soft-drink-still-water",
    });
  });

  it("omits subtype when the label does not classify", () => {
    expect(bundleDrinkFieldsFromPrintedName("House cola", "soft-drink")).toEqual({
      drinkLabel: "House cola",
    });
  });
});

it("keeps a repeated label's category and each pub's stated subtype separate", () => {
  const cache = new Map<string, string | null>();
  for (const drinkSubtype of ["beer-lager", "beer-stout"]) {
    expect(listingBundleDrinkFields({ drinkLabel: "House special", drinkSubtype }, "beer", cache))
      .toEqual({ drinkLabel: "House special", drinkSubtype });
  }
  expect(bundleDrinkFieldsFromPrintedName("House special", "beer", cache)).toEqual({ drinkLabel: "House special" });
  expect(bundleDrinkFieldsFromPrintedName("Guinness", "beer", cache).drinkSubtype).toBe("beer-stout");
  expect(bundleDrinkFieldsFromPrintedName("Guinness", "wine", cache)).toEqual({ drinkLabel: "Guinness" });
});
