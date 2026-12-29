import { describe, expect, it } from "vitest";

import {
  findBrand,
  haystackMatchesBrand,
} from "@/lib/drinkBrands";

describe("drinkBrands", () => {

  it("matches brand needles on word boundaries, not bare substrings", () => {
    const jd = findBrand("jack-daniels");
    expect(jd).not.toBeNull();
    // Alias "jd" must not match inside unrelated words.
    expect(haystackMatchesBrand("adjourned tasting notes", jd!.brand)).toBe(false);
    expect(haystackMatchesBrand("The Furze Wren - JD Wetherspoon", jd!.brand)).toBe(false);
    expect(haystackMatchesBrand("JD Wetherspoon's menu", jd!.brand)).toBe(false);
    expect(haystackMatchesBrand("JD and coke", jd!.brand)).toBe(true);
    expect(haystackMatchesBrand("JD Wetherspoon: JD and coke", jd!.brand)).toBe(true);

    const moretti = findBrand("birra-moretti");
    expect(moretti).not.toBeNull();
    // Alias "moretti" must not match inside "amoretti".
    expect(haystackMatchesBrand("amoretti biscuit stout", moretti!.brand)).toBe(false);
    expect(haystackMatchesBrand("Birra Moretti pint", moretti!.brand)).toBe(true);
  });

  it("does not read a different beer as the brand it shares a name with", () => {
    const neckOil = findBrand("neck-oil")!.brand;
    expect(haystackMatchesBrand("BEAVERTOWN GAMMA RAY", neckOil)).toBe(false);
    expect(haystackMatchesBrand("Beavertown Gamma Ray, Beavertown Neck Oil", neckOil)).toBe(true);
    const budweiser = findBrand("budweiser")!.brand;
    expect(haystackMatchesBrand("Budweiser Budvar", budweiser)).toBe(false);
    expect(haystackMatchesBrand("Budweiser, Budvar", budweiser)).toBe(true);
  });
});
