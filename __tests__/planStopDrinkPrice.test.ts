import { describe, expect, it } from "vitest";

import { planStopPrice } from "@/components/plan/planStopPrice";
import type { DraftStop } from "@/components/plan/PlanComposer";
import { planDrinkName, planStopDrinkPence } from "@/lib/planStopDrinkPrice";
import { routePriceLabel, routePriceTotals } from "@/lib/planRouteView";

const listedPint = { pence: 590, sourceLabel: "Menu", sourceUrl: null, observedAt: "2026-11-02" };
const wineEvidence = {
  category: "wine" as const, pence: 725, serving: null, source: "community" as const,
  reportedAt: "2026-11-02T19:00:00.000Z",
};
const pints = { drinkCategory: null, zeroProof: false };
const wine = { drinkCategory: "wine" as const, zeroProof: false };

describe("a made plan prices a stop only in the plan's drink", () => {
  it("shows the listed pint on a pint plan", () => {
    expect(planStopDrinkPence({ listedPint }, pints)).toBe(590);
    expect(planStopDrinkPence({ listedPint }, { drinkCategory: "beer", zeroProof: false })).toBe(590);
    expect(planStopDrinkPence({ listedPint }, null)).toBe(590);
  });

  it("never shows a pint price on a wine plan", () => {
    expect(planStopDrinkPence({ listedPint }, wine)).toBeNull();
    expect(planStopDrinkPence({ listedPint, selectedDrinkPriceEvidence: wineEvidence }, wine)).toBe(725);
  });

  it("never shows another drink's price, and prices nothing on an alcohol-free plan", () => {
    expect(planStopDrinkPence({ selectedDrinkPriceEvidence: wineEvidence }, { drinkCategory: "gin", zeroProof: false })).toBeNull();
    expect(planStopDrinkPence({ listedPint, selectedDrinkPriceEvidence: wineEvidence }, { drinkCategory: null, zeroProof: true }))
      .toBeNull();
  });

  it("names the plan's drink once", () => {
    expect(planDrinkName(null)).toBe("Pints");
    expect(planDrinkName({ drinkCategory: "beer", zeroProof: false })).toBe("Pints");
    expect(planDrinkName(wine)).toBe("Wine");
    expect(planDrinkName({ drinkCategory: null, zeroProof: true })).toBe("Alcohol-free");
  });
});

describe("the builder prices a stop only in the plan's drink", () => {
  const stop: DraftStop = {
    key: 1, venueId: "a", venueName: "A", alternatives: [], estimatedPintPricePence: 560, priceKind: "listed",
  };

  it("drops a generated pint price once the plan is not priced in pints", () => {
    expect(planStopPrice(stop, undefined, null, true)?.pence).toBe(560);
    expect(planStopPrice(stop, undefined, null, false)).toBeNull();
    expect(planStopPrice({ ...stop, selectedDrinkPriceEvidence: wineEvidence }, undefined, null, false)?.pence).toBe(725);
  });
});

describe("the plan total", () => {
  it("sums only the priced stops and says how many it counted", () => {
    expect(routePriceLabel(routePriceTotals([590, 315, 420]))).toBe("£13.25 a head");
    expect(routePriceLabel(routePriceTotals([590, null, 420]))).toBe("£10.10 for 2 priced stops");
    expect(routePriceLabel(routePriceTotals([590, null]))).toBe("£5.90 for 1 priced stop");
    expect(routePriceLabel(routePriceTotals([null, null]))).toBeNull();
  });
});
