/** @vitest-environment jsdom */

import { act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import type { DraftStop } from "@/components/plan/PlanComposer";
import {
  cards, dom, generated, mount, picked, planStopListHooks, PlanStopList, third,
  type PlanStopListProps,
} from "@/__tests__/helpers/planStopListHarness";
import { priceStandingLabel } from "@/lib/priceTier";

planStopListHooks();

describe("PlanStopList prices", () => {
  it("says that a pub has closed and leaves its price out of the total", async () => {
    const closed = { ...picked, venueId: "venue-1fabngq", venueName: "The Kentish Drovers" };
    await mount({
      ownCrawl: true,
      stops: [generated, closed],
      venues: [{
        id: closed.venueId,
        name: closed.venueName,
        listedPint: { pence: 243, observedAt: null, sourceLabel: null, sourceUrl: null },
      }],
    });
    expect(cards()[1]?.textContent).toContain("The Kentish Drovers");
    expect(cards()[1]?.textContent).toContain("Permanently closed");
    expect(dom.host!.textContent).not.toContain("£2.43");
    expect(dom.host!.querySelector('[role="status"]')?.textContent).toContain("1 priced stop");
  });

  const unpricedStopProps: Partial<PlanStopListProps> = {
    stops: [picked],
    venues: [{ id: picked.venueId, name: picked.venueName, zone: 4, hasRecordedPrice: false }],
    zoneIndex: {
      rows: [{ zone: 4, medianGbp: 4.95, pricedCount: 66, enough: true }],
      ranked: [], dearest: null, cheapest: null, taxGbp: null, computedAt: "2026-11-10T00:00:00Z",
    },
  };

  it.each(["present", "unknown"])("withholds a zone estimate when public-price presence is %s", async (presence) => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({ presence: { [picked.venueId]: presence } }));
    await mount(unpricedStopProps);
    expect(dom.host!.textContent).not.toContain("£4.95");
  });

  it.each(["unknown", "present"])("withholds a saved estimate when public-price presence is %s", async (presence) => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({ presence: { [picked.venueId]: presence } }));
    await mount({ ...unpricedStopProps, stops: [{ ...picked, priceKind: "estimated", estimatedPintPricePence: 600 }] });
    expect(dom.host!.textContent).not.toContain("£6.00");
    expect(dom.host!.textContent).not.toContain("Estimated price");
  });

  it("shows a saved estimate only after a complete absence read", async () => {
    let resolve!: (value: Response) => void;
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>((done) => { resolve = done; }));
    await mount({ ...unpricedStopProps, stops: [{ ...picked, priceKind: "estimated", estimatedPintPricePence: 600 }] });
    expect(dom.host!.textContent).not.toContain("£6.00");
    await act(async () => resolve(Response.json({ presence: { [picked.venueId]: "absent" } })));
    expect(dom.host!.textContent).toContain("£6.00");
  });

  it.each(["rejected", "non-ok", "degraded", "malformed", "malformed-row"])("withholds an estimate after a %s public price read", async (failure) => {
    vi.mocked(fetch).mockImplementation(async () => {
      if (failure === "rejected") throw new Error("offline");
      return {
        ok: failure !== "non-ok",
        json: async () => failure === "malformed" ? {} : {
          presence: { [picked.venueId]: failure === "malformed-row" ? {} : "absent" }, degraded: failure === "degraded",
        },
      } as Response;
    });
    await mount(unpricedStopProps);
    expect(dom.host!.textContent).not.toContain("£4.95");
  });

  it.each([true, false])("replaces cached absence on refresh when a public price exists: %s", async (hasPrice) => {
    const props = await mount(unpricedStopProps);
    expect(dom.host!.textContent).toContain("£4.95");
    const answers: Array<(value: Response) => void> = [];
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>((done) => { answers.push(done); }));

    await act(async () => dom.root!.render(createElement(PlanStopList, { ...props, refreshKey: 1 })));
    expect(dom.host!.textContent).not.toContain("£4.95");

    await act(async () => {
      for (const answer of answers) answer(Response.json({
        presence: { [picked.venueId]: hasPrice ? "present" : "absent" },
      }));
    });
    expect(dom.host!.textContent?.includes("£4.95")).toBe(!hasPrice);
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

  it("includes a confirmed zone estimate in a partial manual crawl subtotal", async () => {
    await mount({
      ownCrawl: true,
      stops: [picked, { ...third, estimatedPintPricePence: null, pintPriceEvidence: undefined }],
      venues: [{ id: picked.venueId, name: picked.venueName, zone: 4, hasRecordedPrice: false }],
      zoneIndex: {
        rows: [{ zone: 4, medianGbp: 4.95, pricedCount: 66, enough: true }],
        ranked: [], dearest: null, cheapest: null, taxGbp: null, computedAt: "2026-11-10T00:00:00Z",
      },
    });
    expect(cards()[0]?.querySelector(".planStop__price")?.textContent).toBe("£4.95");
    expect(cards()[1]?.querySelector(".planStop__price")).toBeNull();
    expect(dom.host!.querySelector('[role="status"]')?.textContent).toContain("£4.95 for 1 priced stop");
  });
});
