/** @vitest-environment jsdom */

import { describe, expect, it } from "vitest";

import type { DraftStop } from "@/components/plan/PlanComposer";
import {
  cards, dom, generated, mount, picked, planStopListHooks, third,
} from "@/__tests__/helpers/planStopListHarness";
import { priceStandingLabel } from "@/lib/priceTier";

planStopListHooks();

describe("PlanStopList prices", () => {
  it("totals the displayed stops and flags a long walk", async () => {
    await mount({
      ownCrawl: true,
      stops: [generated, { ...picked, walkFromVenueId: generated.venueId, walkingMinutesFromPrevious: 42 }],
      venues: [{
        id: picked.venueId,
        name: picked.venueName,
        listedPint: { pence: 480, observedAt: null, sourceLabel: null, sourceUrl: null },
      }],
    });
    const summary = dom.host!.querySelector('[role="status"]');
    expect(summary?.textContent).toContain("£11");
    expect(summary?.textContent).toContain("42 min walk");
    expect(cards()[1]?.textContent).toContain("Long walk");
  });

  it("includes the straight-line leg in a mixed walking total", async () => {
    await mount({
      ownCrawl: true,
      stops: [
        generated,
        { ...picked, walkFromVenueId: generated.venueId, walkingMinutesFromPrevious: 42 },
        { ...third, walkingMinutesFromPrevious: undefined },
      ],
      venues: [
        { id: picked.venueId, name: picked.venueName, lat: 51.50, lng: 0 },
        { id: third.venueId, name: third.venueName, lat: 51.51, lng: 0 },
      ],
    });
    expect(dom.host!.textContent).toContain("About 14 min walk · straight line");
    expect(dom.host!.querySelector('[role="status"]')?.textContent).toContain("About 56 min walk");
  });

  it("never shows a saved estimate as a stop's price", async () => {
    await mount({
      stops: [{ ...picked, priceKind: "estimated", estimatedPintPricePence: 600 }],
      venues: [{ id: picked.venueId, name: picked.venueName, zone: 4, hasRecordedPrice: false }],
    });
    expect(cards()[0]!.querySelector(".planStop__price")).toBeNull();
    expect(dom.host!.textContent).not.toContain("£6.00");
    expect(cards()[0]!.querySelector("small")?.textContent).toBe(priceStandingLabel("none"));
  });

  it("says so when a stop has no pint price and no estimate", async () => {
    const generatedUnpriced: DraftStop = { ...picked, reason: "Close to the heart of the area." };
    await mount({
      stops: [generated, generatedUnpriced],
      venues: [{ id: picked.venueId, name: picked.venueName, zone: 2, hasRecordedPrice: true }],
    });
    const card = cards()[1]!;
    expect(card.querySelector(".planStop__price")).toBeNull();
    expect(card.querySelector("small")?.textContent).toBe(priceStandingLabel("none"));
    expect(cards()[0]!.textContent).not.toContain(priceStandingLabel("none"));
  });

  it("withholds a listed pint for a non-pint plan", async () => {
    await mount({
      stops: [picked], allowPintPrices: false,
      venues: [{ id: picked.venueId, name: picked.venueName, hasRecordedPrice: true,
        listedPint: { pence: 243, sourceLabel: "Pint Prices", sourceUrl: "https://www.pint-prices.com/pub/holborn-arms", observedAt: "2026-11-09" } }],
    });
    expect(cards()[0]!.querySelector(".planStop__price")).toBeNull();
    expect(cards()[0]!.textContent).not.toContain("1 pint");
  });

  it("shows the index's listed pint for a picked stop that carries no price", async () => {
    await mount({
      stops: [picked],
      venues: [{
        id: picked.venueId, name: picked.venueName, hasRecordedPrice: true,
        listedPint: {
          pence: 243,
          sourceLabel: "Pint Prices",
          sourceUrl: "https://www.pint-prices.com/pub/holborn-arms",
          observedAt: "2026-11-09",
        },
      }],
    });
    const card = cards()[0]!;
    expect(card.querySelector(".planStop__price")?.textContent).toContain("£2.43");
    expect(card.textContent).not.toContain("Pint Prices");
    expect(card.textContent).not.toContain(priceStandingLabel("none"));
  });

  it("prints the route's area only on stops the generator placed there", async () => {
    await mount();
    const meta = cards().map((card) => card.querySelector(".planStop__meta")?.textContent ?? null);
    expect(meta).toEqual(["Clapham", null, "Clapham"]);
  });

  it("shows the price for a confirmed pint without its provenance in the stop", async () => {
    await mount({ stops: [{
      ...generated,
      venueName: "The Beehive",
      estimatedPintPricePence: 289,
      pintPriceEvidence: {
        venueId: generated.venueId, pence: 289, serving: "pint",
        source: { label: "Pint Prices", url: "https://pint-prices.com/", observedAt: "2026-10-01T23:30:00.000Z" },
      },
    }] });
    const card = cards()[0]!;
    expect(card.querySelector(".planStop__price")?.textContent).toBe("£2.89");
    expect(card.querySelector(".planStop__price")?.classList.contains("priceBand-cheap")).toBe(true);
    expect(card.textContent).not.toMatch(/Pint Prices|2 October 2026/);
  });

  it("shows a listed amount with unknown serving size and never an estimate", async () => {
    const evidence = {
      venueId: generated.venueId, pence: 620, serving: null,
      source: { label: "Pub menu", url: null, observedAt: null },
    };
    await mount({ stops: [
      { ...generated, pintPriceEvidence: evidence },
      { ...third, priceKind: "estimated", pintPriceEvidence: evidence },
    ] });
    expect(cards()[0]!.querySelector(".planStop__price")?.textContent).toBe("£6.20");
    expect(cards()[0]!.querySelector(".planStop__price")?.className).toBe("planStop__price");
    expect(cards()[1]!.querySelector(".planStop__price")).toBeNull();
  });

  it("keeps the amount in neutral ink when the same price belongs to another pub", async () => {
    await mount({ stops: [{
      ...generated,
      pintPriceEvidence: {
        venueId: "another-pub", pence: 620, serving: "pint",
        source: { label: "Another pub menu", url: "https://example.com/another", observedAt: "2026-10-02" },
      },
    }] });
    const card = cards()[0]!;
    expect(card.querySelector(".planStop__price")?.textContent).toBe("£6.20");
    expect(card.querySelector(".planStop__price")?.className).toBe("planStop__price");
  });

  it("prints the area on an unpriced first stop the generator placed", async () => {
    const unpriced: DraftStop = { key: 1, venueId: "venue-one", venueName: "The Windmill", reason: "Close to the heart of the area.", alternatives: [] };
    await mount({ stops: [unpriced, picked] });
    const meta = cards().map((card) => card.querySelector(".planStop__meta")?.textContent ?? null);
    expect(meta).toEqual(["Clapham", null]);
  });

});
