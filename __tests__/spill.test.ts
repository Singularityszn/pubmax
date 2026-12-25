import { describe, expect, it } from "vitest";

import {
  buildWithSuffix,
  clampPriceGbp,
  MIN_PRICE_GBP,
  stepPrice,
} from "@/lib/spill";

describe("spill: price stepper", () => {

  it("clamps at the minimum and never goes negative or to zero", () => {
    expect(clampPriceGbp(-5)).toBe(MIN_PRICE_GBP);
    expect(Number(stepPrice(String(MIN_PRICE_GBP), -1))).toBe(MIN_PRICE_GBP);
  });
});

describe("spill: with-suffix builder", () => {

  it("never folds a handle into the note: a handle waits for consent", () => {
    expect(buildWithSuffix("@sam, @priya")).toBe("");
    expect(buildWithSuffix("@sam, the lads")).toBe("with the, lads");
  });
});
