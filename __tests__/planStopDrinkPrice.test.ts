import { describe, expect, it } from "vitest";

import { planStopPrice } from "@/components/plan/planStopPrice";
import { stopZoneEstimate } from "@/components/plan/usePlanPriceAbsence";
import type { DraftStop } from "@/components/plan/PlanComposer";
import { planDrinkName, planStopDrinkPence } from "@/lib/planStopDrinkPrice";
import { routePriceLabel, routePriceTotals } from "@/lib/planRouteView";
import { planVenueOptions } from "@/lib/planVenueOptions";
import { zonePintIndexFromSlimPayload } from "@/lib/zonePriceEstimate";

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

  it("uses the builder's area estimate after the listed pint and before no price", () => {
    expect(planStopDrinkPence({ estimatedPintPricePence: 530 }, pints)).toBe(530);
    expect(planStopDrinkPence({ listedPint, estimatedPintPricePence: 530 }, pints)).toBe(590);
    expect(planStopDrinkPence({ estimatedPintPricePence: 530 }, wine)).toBeNull();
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

describe("a stop with no recorded price", () => {
  it("shows the estimate the pub sheet shows, not the zone median", () => {
    const priced = Array.from({ length: 12 }, (_, index) => ({
      id: `priced-${index}`, name: `Priced ${index}`, kind: "pub", zone: 1, cheapestPrice: 6.35,
    }));
    const harp = {
      id: "harp", name: "The Harp", kind: "pub", zone: 1, cheapestPrice: null, hasRecordedPrice: false,
      estimate: { priceGbp: 6.7, basis: "nearby:0.8", sampleSize: 64, computedAt: "2026-12-06T16:05:28.000Z" },
    };
    const lyric = { id: "lyric", name: "The Lyric", kind: "pub", zone: 1, cheapestPrice: null, hasRecordedPrice: false };
    const durham = {
      id: "durham", name: "Seven Stars", kind: "pub", zone: null, cheapestPrice: null, hasRecordedPrice: false,
      estimate: { priceGbp: 5.3, basis: "locality:Durham", sampleSize: 9, computedAt: "2026-12-06T18:11:07.000Z" },
    };
    const rows = [...priced, harp, lyric, durham];
    const zoneIndex = zonePintIndexFromSlimPayload(rows, "2026-12-06T16:05:28.000Z");
    const venues = new Map(planVenueOptions(rows).map((venue) => [venue.id, venue]));
    const stop = (venueId: string) => ({ venueId, venueName: venueId }) as DraftStop;

    expect(stopZoneEstimate(stop("harp"), venues.get("harp"), zoneIndex)).toMatchObject({ pence: 670, stamp: { text: "£6.70" } });
    expect(stopZoneEstimate(stop("lyric"), venues.get("lyric"), zoneIndex)).toMatchObject({ pence: 635, stamp: { text: "£6.35" } });
    expect(stopZoneEstimate(stop("durham"), venues.get("durham"), zoneIndex)).toMatchObject({ pence: 530, stamp: { text: "£5.30" } });
  });
});
