// @vitest-environment jsdom

import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VenuePeekPintPrice from "@/components/map/VenuePeekPintPrice";
import { venuePriceLane } from "@/lib/venuePriceLane";
import { VenueActionLensPrice } from "@/components/map/inspector/VenueActionSummary";

type Props = ComponentProps<typeof VenuePeekPintPrice>;

const NOW = "2026-10-10T12:00:00.000Z";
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
  expect(host.querySelector('[data-estimate-legend]')).toBeNull();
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
});

describe("price summaries keep publishers and observation dates internal", () => {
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
});

describe("other action-card prices omit attribution", () => {
  it.each([true, false])("names the exact menu serving from the budget pin with compact=%s", async (compact) => {
    await act(async () => root.render(createElement(VenueActionLensPrice, {
      venueId: "lens-test", noun: "wine", status: "ready", compact,
      price: { venueId: "lens-test", priceGbp: 5, category: "wine", categoryLabel: "Wine", source: "listed-menu",
        drinkLabel: "Chenin Blanc", servingSize: "125ml", sourceUrl: "https://example.com/menu", observedAt: NOW },
    })));
    expect(host.textContent).toBe("£5.00Chenin Blanc, 125ml");
    expect(host.querySelector("a, time")).toBeNull();
  });
});
