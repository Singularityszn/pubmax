/** @vitest-environment jsdom */

import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DraftStop } from "@/components/plan/PlanComposer";
import {
  cards, dom, generated, mount, picked, planStopListHooks, PlanStopList, third,
  type PlanStopListProps,
} from "@/__tests__/helpers/planStopListHarness";
import { priceStandingLabel } from "@/lib/priceTier";
import { __resetWarmVenueDetail } from "@/lib/warmVenueDetail";

planStopListHooks();
afterEach(__resetWarmVenueDetail);

describe("PlanStopList prices", () => {
  it("shows a dated drink report without adding it to a total", async () => {
    await mount({
      ownCrawl: true, allowPintPrices: false,
      stops: [{ ...picked, selectedDrinkPriceEvidence: {
        category: "wine", pence: 550, serving: null, source: "community", reportedAt: "2026-09-25T23:30:00.000Z",
      } }],
    });
    expect(cards()[0]?.textContent).toContain("£5.50");
    expect(dom.host!.querySelector('[role="status"]')?.textContent).not.toContain("£");
    expect(cards()[0]?.textContent).toContain("Wine · Reported 26 September 2026");
  });

  it("uses euros for a listed Irish pint and its total", async () => {
    const venueId = "venue-ie-w294962764";
    const venueName = "The Temple Bar";
    await mount({
      ownCrawl: true,
      stops: [{ ...picked, venueId, venueName }],
      venues: [{ id: venueId, name: venueName, listedPint: { pence: 863, observedAt: null, sourceLabel: null, sourceUrl: null } }],
    });
    expect(cards()[0]?.textContent).toContain("€8.63");
    expect(dom.host!.querySelector('[role="status"]')?.textContent).toContain("€8.63");
    expect(dom.host!.textContent).not.toContain("£");
  });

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

  it("waits for the selected stop's shared presence read", async () => {
    let resolve!: (value: Response) => void;
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>((done) => { resolve = done; }));
    await mount(unpricedStopProps);
    expect(dom.host!.textContent).not.toContain("£4.95");
    await act(async () => resolve(Response.json({ presence: { [picked.venueId]: "absent" } })));
    expect(dom.host!.textContent).toContain("£4.95");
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

  it("checks public prices again when a stop returns to the plan", async () => {
    const props = await mount(unpricedStopProps);
    expect(dom.host!.textContent).toContain("£4.95");
    await act(async () => dom.root!.render(createElement(PlanStopList, { ...props, stops: [] })));
    vi.mocked(fetch).mockImplementation(async () => ({
      ok: true, json: async () => ({ presence: { [picked.venueId]: "present" } }),
    } as Response));
    await act(async () => dom.root!.render(createElement(PlanStopList, props)));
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

  it("ignores a previous refresh's absence when its response arrives late", async () => {
    const answers: Array<(value: Response) => void> = [];
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>((done) => { answers.push(done); }));
    const props = await mount(unpricedStopProps);
    vi.mocked(fetch).mockImplementation(async () => Response.json({ presence: { [picked.venueId]: "present" } }));

    await act(async () => dom.root!.render(createElement(PlanStopList, { ...props, refreshKey: 1 })));
    expect(dom.host!.textContent).not.toContain("£4.95");

    await act(async () => {
      for (const answer of answers) answer(Response.json({ presence: { [picked.venueId]: "absent" } }));
    });
    expect(dom.host!.textContent).not.toContain("£4.95");
  });

  it("keeps the current estimate when a removed stop's read completes", async () => {
    const answers: Array<(value: Response) => void> = [];
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>((done) => { answers.push(done); }));
    const props = await mount(unpricedStopProps);
    vi.mocked(fetch).mockImplementation(async () => ({
      ok: true, json: async () => ({ presence: { "another-pub": "absent" } }),
    } as Response));
    await act(async () => dom.root!.render(createElement(PlanStopList, {
      ...props,
      stops: [{ ...picked, venueId: "another-pub" }],
      venues: [{ id: "another-pub", name: "Another Pub", zone: 4, hasRecordedPrice: false }],
    })));
    expect(dom.host!.textContent).toContain("£4.95");
    await act(async () => {
      for (const answer of answers) answer({ ok: true, json: async () => ({ presence: { [picked.venueId]: "absent" } }) } as Response);
    });
    expect(dom.host!.textContent).toContain("£4.95");
  });

  it.each([true, undefined])("withholds a chosen stop estimate when recorded-price availability is %s", async (hasRecordedPrice) => {
    await mount({
      stops: [picked],
      venues: [{ id: picked.venueId, name: picked.venueName, zone: 4, hasRecordedPrice }],
      zoneIndex: {
        rows: [{ zone: 4, medianGbp: 4.95, pricedCount: 66, enough: true }],
        ranked: [], dearest: null, cheapest: null, taxGbp: null,
        computedAt: "2026-11-10T00:00:00Z",
      },
    });
    expect(dom.host!.textContent).not.toContain("£4.95");
    expect(dom.host!.textContent).not.toContain("Zone 4 estimate");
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

  it("shows each pub's own location, even when a generated stop is outside the requested area", async () => {
    const beehive = { ...generated, venueName: "The Beehive" };
    const windmill = { ...generated, key: 4, venueId: "venue-four" };
    const address = "407-409 Brixton Rd, London SW9 7DG, UK";
    vi.mocked(fetch).mockImplementation(async (url) => {
      const id = new URL(String(url), "http://localhost").pathname.split("/").pop();
      return Response.json({ venue: { id, address: id === beehive.venueId ? address : "Clapham" } });
    });
    await mount({
      stops: [beehive, picked, third, windmill],
      venues: [
        { id: "another-pub", name: beehive.venueName, locality: "Clapham" },
        { id: beehive.venueId, name: beehive.venueName, borough: "Lambeth" },
        { id: picked.venueId, name: picked.venueName, locality: "Holborn", borough: "Camden" },
        { id: windmill.venueId, name: windmill.venueName, address: "Clapham Common South Side", borough: "Lambeth" },
      ],
    });
    const meta = cards().map((card) => card.querySelector(".planStop__meta")?.textContent ?? null);
    expect(meta).toEqual([address, "Holborn", null, "Clapham Common South Side"]);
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

  it("distinguishes an estimate from a listed amount with unknown serving size", async () => {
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
    expect(cards()[1]!.querySelector(".planStop__price")?.className).toBe("planStop__price");
    expect(cards()[1]!.querySelector(".planStop__price")?.textContent).toMatch(/^£/);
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

});
