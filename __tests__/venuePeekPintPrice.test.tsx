// @vitest-environment jsdom

import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { compareDrinkFor } from "@/components/map/VenueCompareDrink";
import VenuePeekPintPrice from "@/components/map/VenuePeekPintPrice";
import { PRICE_PENDING_LINE, venuePriceLane } from "@/lib/venuePriceLane";
import { VenueActionFavoritePintPrice, VenueActionLensPrice } from "@/components/map/inspector/VenueActionSummary";
import { slimVenueToPin } from "@/lib/slimPins";

type Props = ComponentProps<typeof VenuePeekPintPrice>;

it("does not send someone from a different pint to a regular Peroni comparison", () => {
  const map = { brand: null, laneLabel: "Pint", namesBeers: true };
  const venue = { cheapestPint: "Peroni GF" };
  expect(compareDrinkFor(venue, map)).toEqual({ brandId: null, label: "pint" });
  const brand = { brandId: "peroni", label: "Peroni" };
  expect(compareDrinkFor({ cheapestPint: "Peroni Nastro Azzurro" }, map)).toEqual(brand);
  expect(compareDrinkFor(venue, { ...map, brand })).toEqual(brand);
});

const NOW = "2026-10-10T12:00:00.000Z";
const estimate = {
  priceGbp: 6.5, computedAt: NOW, basis: "regional_baseline:camden", sampleSize: 8,
};
const DEFAULTS: Props = {
  venueId: "venue-4xlgb0",
  isPub: true,
  lane: null,
  bundle: {},
  pintTrust: null,
  detailLoading: true,
  priceReadStatus: "ready",
  dropReadStatus: "ready",
  onLog: () => {},
};

const HELD: Array<{
  name: string;
  lane: NonNullable<Props["lane"]>;
  trust?: Props["pintTrust"];
  figure: string;
}> = [
  {
    name: "confirmed", lane: { lane: "contributor", contributorPrice: 4.7 },
    trust: "confirmed", figure: "£4.70",
  },
  {
    name: "corroborated", lane: { lane: "contributor", contributorPrice: 4.7 },
    trust: "corroborated", figure: "£4.70",
  },
  {
    name: "sourced", lane: {
      lane: "sourced", cheapestPrice: 4.7,
      sourcedPrice: { provenance: "sourced", sourceLabel: "Pub menu", sourceUrl: "https://example.com/menu", observedAt: NOW },
    },
    figure: "£4.70",
  },
  {
    name: "listed", lane: {
      lane: "listed", listed: { priceGbp: 4.7, sourceUrl: "https://example.com/menu", observedAt: NOW },
    },
    figure: "£4.70",
  },
  {
    name: "baseline", lane: {
      lane: "baseline", cheapestPrice: 4.7, standing: "none", publisher: null,
      observedOn: NOW.slice(0, 10),
    },
    figure: "£4.70",
  },
  {
    name: "provisional", lane: { lane: "provisional", provisionalPrice: 4.7, observedAt: NOW },
    trust: "logged-once", figure: "£4.70",
  },
  {
    name: "disputed", lane: {
      lane: "disputed", split: { prices: [4.5, 4.7], reporters: 2 }, observedAt: NOW,
    },
    trust: "disputed", figure: "£4.50-£4.70",
  },
];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ deals: [] }))));
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function render(overrides: Partial<Props>) {
  await act(async () => root.render(createElement(VenuePeekPintPrice, { ...DEFAULTS, ...overrides })));
}

function expectHeldEvidence(fixture: typeof HELD[number]) {
  expect(host.querySelectorAll(".priceBadge, strong")).toHaveLength(1);
  const visible = host.cloneNode(true) as HTMLElement;
  visible.querySelectorAll(".sr-only").forEach((node) => node.remove());
  expect(visible.querySelector(".priceBadge, strong")?.textContent).toBe(fixture.figure);
  expect(visible.textContent).toBe(`${fixture.figure}Pint`);
  expect(host.querySelector(".sr-only")?.textContent ?? null).toBe(null);
  if (fixture.trust) {
    expect(host.querySelector("[data-pint-trust]")?.getAttribute("data-pint-trust")).toBe(fixture.trust);
  }
  expect(host.querySelector("a, time, [data-price-source], [data-price-dated]")).toBeNull();
}

describe("held pint evidence while venue details load", () => {
  it("names the listed pint beside its headline price", async () => {
    await render({ lane: { lane: "listed", listed: { priceGbp: 4.19, sourceUrl: "https://example.com", observedAt: NOW, drinkLabel: "Guinness", servingSize: "Pint" } }, detailLoading: false });
    expect(host.textContent).toContain("£4.19Guinness · Pint");
    for (const drinkLabel of ["Share Menu DRAUGHT BEERS AND CIDERS Young's original", "Now", "Copenhagen , Denmark", "4.6%", "Pint"]) {
      await render({ lane: { lane: "listed", listed: { priceGbp: 4.19, sourceUrl: "https://example.com", observedAt: NOW, drinkLabel } }, detailLoading: false });
      expect(document.querySelector("small")?.textContent, drinkLabel).toBe("Pint");
    }
  });

  it("does not give an estimate an unqualified figure in the compact summary", async () => {
    await render({ lane: { lane: "estimate", estimate }, bundle: { estimate }, detailLoading: false, compact: true });
    expect(host.textContent).toContain("£6.50");
    expect(host.textContent).toBe("£6.50Pint");
  });

  it("recognises a non-pint deal as price evidence", async () => {
    const deal = { id: "wine", venueId: DEFAULTS.venueId, drinkCategory: "wine", drink: "House wine", measure: "175ml", measureLabel: "", priceGbp: 4.5, schedule: { days: [5], start: "16:00", end: "19:00" }, endDate: null, conditions: "", reportedAt: NOW };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ deals: [deal] }))));
    await render({ detailLoading: false });
    expect(host.textContent).not.toContain("No price yet");
    expect(host.textContent).not.toContain("Be the first");
    expect(host.textContent).toContain("regular");
  });
  it.each(["loading", "unavailable"])("does not claim absence while deals are %s", async (status) => {
    vi.stubGlobal("fetch", status === "loading"
      ? vi.fn(() => new Promise<Response>(() => {}))
      : vi.fn(async () => new Response("{}", { status: 503 })));
    await render({ detailLoading: false });
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    expect(host.textContent).not.toContain("No price yet");
    expect(host.textContent).not.toContain("Be the first");
  });
  it.each(HELD)("preserves the $name figure without attribution before and after detail settlement", async (fixture) => {
    for (const detailLoading of [true, false]) {
      for (const refreshing of [false, true]) {
        await render({
          lane: fixture.lane, pintTrust: fixture.trust ?? null, detailLoading,
          priceReadStatus: refreshing ? "loading" : "ready",
          dropReadStatus: refreshing ? "idle" : "ready",
        });
        expectHeldEvidence(fixture);
        expect(host.querySelector('[role="status"]')).toBeNull();
      }
    }
  });

  it.each(HELD)("preserves the $name evidence when the latest logged-price read fails", async (fixture) => {
    await render({
      lane: fixture.lane, pintTrust: fixture.trust ?? null, detailLoading: false,
      priceReadStatus: "degraded", dropReadStatus: "unavailable",
    });
    expectHeldEvidence(fixture);
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it.each(["absence", "estimate"])("keeps %s pending until details and both price reads settle", async (name) => {
    const evidence: Partial<Props> = name === "estimate"
      ? { lane: { lane: "estimate", estimate }, bundle: { estimate } }
      : {};
    for (const pending of [
      { detailLoading: true, priceReadStatus: "ready", dropReadStatus: "ready" },
      { detailLoading: false, priceReadStatus: "idle", dropReadStatus: "ready" },
      { detailLoading: false, priceReadStatus: "loading", dropReadStatus: "ready" },
      { detailLoading: false, priceReadStatus: "ready", dropReadStatus: "idle" },
    ] as const) {
      await render({ ...evidence, ...pending });
      expect(host.textContent).toBe("Loading prices…");
      expect(host.querySelector('[role="status"]')).not.toBeNull();
      expect(host.querySelector("button")).toBeNull();
    }
    const onLog = vi.fn();
    await render({ ...evidence, detailLoading: false, onLog });
    if (name === "estimate") {
      expect(host.querySelector('strong')?.textContent).toBe("£6.50");
      expect(host.querySelector(".priceBadge")).toBeNull();
    } else {
      expect(host.textContent).toBe("No price yet.Be the first →");
      await act(async () => host.querySelector("button")?.click());
      expect(onLog).toHaveBeenCalledOnce();
    }
  });

  it.each(["absence", "estimate"])("names an unavailable read instead of the %s fallback", async (name) => {
    const evidence: Partial<Props> = name === "estimate"
      ? { lane: { lane: "estimate", estimate }, bundle: { estimate } }
      : {};
    await render({ ...evidence, detailLoading: false, dropReadStatus: "unavailable" });
    expect(host.textContent).toContain("could not read");
    expect(host.textContent).not.toContain(PRICE_PENDING_LINE);
    expect(host.textContent).not.toContain("No price yet");
    expect(host.textContent).not.toContain("Be the first");
    expect(host.querySelector("button")).toBeNull();
  });

  it("keeps a non-pub's anchor visible while details load", async () => {
    await render({ isPub: false, lane: { lane: "anchor", anchorLabel: "Lunch", cheapestPrice: 12 } });
    expect(host.textContent).toBe("£12.00");
  });
});

describe("price summaries keep publishers and observation dates internal", () => {
  it.each(HELD)("shows only the $name figure in compact and wide layouts", async (fixture) => {
    for (const compact of [true, false]) {
      await render({
        lane: fixture.lane, pintTrust: fixture.trust ?? null,
        detailLoading: false, compact,
      });
      expectHeldEvidence(fixture);
    }
  });

  it.each([true, false])("omits a baseline publisher with compact=%s", async (compact) => {
    await render({
      lane: {
        lane: "baseline", cheapestPrice: 5.2, standing: "listed",
        publisher: { label: "Pint Prices", url: "https://www.pint-prices.com/pub/example" },
        observedOn: "2026-10-09",
      },
      detailLoading: false, compact,
    });
    expect(host.textContent).toBe("£5.20Pint");
    expect(host.querySelector("a")).toBeNull();
  });

  it.each([true, false])("distinguishes an assumed operator serving from a measured pint with compact=%s", async (compact) => {
    const listed = { priceGbp: 6, sourceUrl: "https://example.com/menu", publisher: "example.com",
      drinkLabel: "Amstel", servingSize: "pint", observedAt: NOW };
    const update = { drinkName: "Amstel", category: "beer" as const, venueKey: "venue-1137z1c",
      lane: "publisher" as const, priceGbp: 6, servingSize: "unknown", observedAt: NOW,
      source: { url: listed.sourceUrl, label: listed.publisher, licence: "Menu prices" } };
    const view = async (items: Array<typeof update>) => {
      const venue = { cheapestPrice: 6.2, priceUpdates: { drink: items, food: [] } };
      const lane = venuePriceLane(venue, null, null, { listed });
      await render({ lane, bundle: { listed }, detailLoading: false, compact });
      return host.textContent;
    };
    expect(await view([update])).toBe("£6.00Amstel · Pint (assumed)");
    const stated = { ...update, servingSize: "Pint" };
    for (const row of [
      stated, { ...update, drinkName: "Amstel Unfiltered" }, { ...update, observedAt: "2026-10-09" },
      { ...update, priceGbp: 5.5 }, { ...update, source: { ...update.source, url: "https://example.com/other" } },
    ]) expect(await view([row])).toBe("£6.00Amstel · Pint");
    expect(await view([update, stated])).toBe("£6.00Amstel · Pint");
    expect(await view([stated, update])).toBe("£6.00Amstel · Pint");
  });

  it("names the drink a baseline figure buys", async () => {
    await render({
      lane: {
        lane: "baseline", cheapestPrice: 2.89, drinkLabel: "Bud Light", standing: "listed",
        publisher: null, observedOn: "2026-11-09",
      },
      detailLoading: false, compact: false,
    });
    expect(host.textContent).toBe("£2.89Bud Light · Pint");
  });
});

describe("other action-card prices omit attribution", () => {
  it.each([true, false])("renders a favourite pint without its publisher or date with compact=%s", async (compact) => {
    const venue = {
      ...slimVenueToPin({
        id: "favourite-test", name: "The Test Arms", lat: 51.52, lng: -0.11,
        borough: "Camden", cheapestPrice: 4.2, kind: "pub",
      }),
      cheapestPint: "Guinness", priceSource: "Guinndex", priceObservedAt: NOW,
    };
    await act(async () => root.render(createElement(VenueActionFavoritePintPrice, {
      venue, beer: { id: "guinness", label: "Guinness" }, checking: false, compact,
    })));
    expect(host.textContent).toBe("£4.20Guinness, pint");
    expect(host.querySelector("a, time")).toBeNull();
    expect(host.querySelector("small")?.textContent).toBe("Guinness, pint");
  });

  it("does not call a Camden Pale Ale a Camden Hells pint", async () => {
    const venue = {
      ...slimVenueToPin({
        id: "favourite-miss", name: "The Scottish Stores", lat: 51.53, lng: -0.11,
        borough: "Islington", cheapestPrice: 6.5, kind: "pub",
      }),
      cheapestPint: "Camden Pale Ale", priceSource: "Menu", priceObservedAt: NOW,
    };
    await act(async () => root.render(createElement(VenueActionFavoritePintPrice, {
      venue, beer: { id: "camden-hells", label: "Camden Hells" }, checking: false, compact: false,
    })));
    expect(host.textContent).toBe("Camden Hells price unavailable");
    expect(host.textContent).not.toContain("£6.50");
  });

  it.each([true, false])("names the exact menu serving from the budget pin with compact=%s", async (compact) => {
    await act(async () => root.render(createElement(VenueActionLensPrice, {
      venueId: "lens-test", noun: "wine", status: "ready", compact,
      price: { venueId: "lens-test", priceGbp: 5, category: "wine", categoryLabel: "Wine", source: "listed-menu",
        drinkLabel: "Chenin Blanc", servingSize: "125ml", sourceUrl: "https://example.com/menu", observedAt: NOW },
    })));
    expect(host.textContent).toBe("£5.00Chenin Blanc, 125ml");
    expect(host.querySelector("a, time")).toBeNull();
  });

  it.each([true, false])("renders a lens price without its publisher or date with compact=%s", async (compact) => {
    await act(async () => root.render(createElement(VenueActionLensPrice, {
      venueId: "lens-test", noun: "wine", status: "ready", compact,
      price: {
        venueId: "lens-test", priceGbp: 6, category: "wine", categoryLabel: "Wine", source: "community",
        submittedAt: Date.parse(NOW),
      },
    })));
    expect(host.textContent).toBe(compact ? "£6.00" : "£6.00Wine");
    expect(host.querySelector("a, time")).toBeNull();
  });
});
