import { describe, expect, it } from "vitest";

import {
  drinkSubtypeFromText,
  findSubtype,
  haystackMatchesSubtype,
} from "@/lib/drinkSubtypes";

describe("drinkSubtypeFromText", () => {
  it("classifies the captain's examples", () => {
    expect(drinkSubtypeFromText("White rum")?.id).toBe("rum-white");
    expect(drinkSubtypeFromText("Black rum")?.id).toBe("rum-dark");
    expect(drinkSubtypeFromText("Dark rum & coke")?.id).toBe("rum-dark");
    expect(drinkSubtypeFromText("Spiced rum")?.id).toBe("rum-spiced");
    expect(drinkSubtypeFromText("Japanese whisky")?.id).toBe("whisky-japanese");
    expect(drinkSubtypeFromText("Islay single malt")?.id).toBe("whisky-single-malt");
  });

  it("recognises Jura's bourbon cask as a single malt and keeps other bourbons visible", () => {
    const malt = findSubtype("whisky-single-malt")!;
    const bourbon = findSubtype("whisky-bourbon")!;
    for (const name of ["Jura Bourbon Cask", "JURA - AMERICAN BOURBON CASK 40%"]) {
      expect(drinkSubtypeFromText(name)).toBe(malt);
      expect(drinkSubtypeFromText(name, "whisky")).toBe(malt);
      expect(haystackMatchesSubtype(name, malt)).toBe(true);
      expect(haystackMatchesSubtype(name, bourbon)).toBe(false);
    }
    expect(drinkSubtypeFromText("Four Roses Bourbon", "whisky")).toBe(bourbon);
    expect(haystackMatchesSubtype("Jura Bourbon Cask / Four Roses Bourbon", bourbon)).toBe(true);
    expect(haystackMatchesSubtype("Bourbon and Jura American Bourbon Cask", bourbon)).toBe(true);
    expect(haystackMatchesSubtype("Jura / Bourbon Cask", malt)).toBe(false);
  });

  it("does not join separate Pepsi and Diet Coke list items into Diet Pepsi", () => {
    expect(drinkSubtypeFromText("Pepsi Diet", "soft-drink")?.id).toBe(
      "soft-drink-diet-pepsi",
    );
    expect(drinkSubtypeFromText("Soft drink Soda, Sprite, Pepsi & Diet Coke", "soft-drink")?.id).toBe(
      "soft-drink-diet-coke",
    );
  });
});
