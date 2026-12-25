import { describe, expect, it } from "vitest";

import {
  drinkSubtypeFromText,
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

  it("does not join separate Pepsi and Diet Coke list items into Diet Pepsi", () => {
    expect(drinkSubtypeFromText("Pepsi Diet", "soft-drink")?.id).toBe(
      "soft-drink-diet-pepsi",
    );
    expect(drinkSubtypeFromText("Soft drink Soda, Sprite, Pepsi & Diet Coke", "soft-drink")?.id).toBe(
      "soft-drink-diet-coke",
    );
  });
});
