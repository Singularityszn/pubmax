// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MapPriceFilterChips from "@/components/map/MapPriceFilterChips";
import MobilePriceChoices from "@/components/map/MobilePriceChoices";
import { useLocalBeerPrices } from "@/components/map/pubmap/useLocalBeerPrices";
import { EuroBudgetContext } from "@/components/map/usePintBudgetChoices";
import { buildUkBasePubListModel, type UkBasePubListModel } from "@/lib/mapVenueList";
import { pintBudgetForControls } from "@/lib/mapSearchView";
import { mapPriceLegend } from "@/lib/mapPriceLegend";
import {
  nearestPintPriceCap,
  nearestPintPriceCapIndex,
  PINT_PRICE_CAPS,
  PINT_PRICE_CAPS_ASCENDING,
  pintPriceCapIsActive,
} from "@/lib/pintPriceCaps";
import { initialFilters, NO_PINT_PRICE_CAP } from "@/lib/venues";

// ONE SET OF PINT PRICE CAPS (launch UX micro-fix 3). The desktop chips, the
// phone's segmented row and the rail slider each offered a different set. They
// read lib/pintPriceCaps.ts now, so a reader meets the same five answers at
// every width.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the shared pint price caps", () => {

  it("snaps any figure to its nearest cap, and a tie to the looser one", () => {
    expect(nearestPintPriceCap(5.5).maxPrice).toBe(5.5);
    expect(nearestPintPriceCap(5.6).maxPrice).toBe(5.5);
    expect(nearestPintPriceCap(5.75).maxPrice).toBe(6);
    expect(nearestPintPriceCap(6.5).maxPrice).toBe(7);
    expect(nearestPintPriceCap(8.5).maxPrice).toBe(NO_PINT_PRICE_CAP);
    expect(nearestPintPriceCap(5).maxPrice).toBe(5);
    expect(nearestPintPriceCap(5.2).maxPrice).toBe(5);
    expect(nearestPintPriceCap(5.25).maxPrice).toBe(5.5);
    expect(nearestPintPriceCap(4).maxPrice).toBe(5);
    expect(nearestPintPriceCap(99).maxPrice).toBe(NO_PINT_PRICE_CAP);
    expect(nearestPintPriceCap(Number.NaN).maxPrice).toBe(NO_PINT_PRICE_CAP);
    expect(nearestPintPriceCapIndex(initialFilters.maxPrice)).toBe(PINT_PRICE_CAPS_ASCENDING.length - 1);
  });

  it("selects Any only when no cap applies, so an actual £11 or £12 cap is never Any", () => {
    expect(pintPriceCapIsActive(NO_PINT_PRICE_CAP, NO_PINT_PRICE_CAP)).toBe(true);
    expect(pintPriceCapIsActive(Number.POSITIVE_INFINITY, NO_PINT_PRICE_CAP)).toBe(true);
    expect(pintPriceCapIsActive(11, NO_PINT_PRICE_CAP)).toBe(false);
    expect(pintPriceCapIsActive(12, NO_PINT_PRICE_CAP)).toBe(false);
    expect(pintPriceCapIsActive(7, NO_PINT_PRICE_CAP)).toBe(false);
    expect(pintPriceCapIsActive(6, 6)).toBe(true);
    expect(pintPriceCapIsActive(Number.NaN, NO_PINT_PRICE_CAP)).toBe(true);
    expect(pintPriceCapIsActive(Number.NaN, 6)).toBe(false);
  });
});

describe("the rail's max pint slider", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("walks the shared caps and writes only a cap the chips also offer", async () => {
    const { default: ControlRail } = await import("@/components/map/ControlRail");
    const onFiltersChange = vi.fn();
    const noop = () => undefined;
    const props = {
      mode: "suggest",
      onModeChange: noop,
      filters: { ...initialFilters, maxPrice: 6.25 },
      onFiltersChange,
      filteredVenues: [],
      builtCount: 0,
      onClearBuilt: noop,
      onLoadCrawl: noop,
      onNearbyCrawl: noop,
      nearbyLoading: false,
      nearbyError: null,
      savedOnly: false,
      onSavedOnlyChange: noop,
    } as never;
    act(() => root.render(createElement(ControlRail, props)));

    const slider = host.querySelector<HTMLInputElement>('input[aria-label="Maximum pint price"]');
    expect(slider).not.toBeNull();
    expect(slider!.min).toBe("0");
    expect(slider!.max).toBe(String(PINT_PRICE_CAPS_ASCENDING.length - 1));
    expect(slider!.step).toBe("1");
    // An applied figure off the preset set (£6.25) keeps its slider stop but prints the budget it applies.
    expect(slider!.value).toBe("2");
    expect(slider!.getAttribute("aria-valuetext")).toBe("≤ £6.25");
    expect(host.querySelector(".rangeLine strong")?.textContent).toBe("≤ £6.25");
    act(() => root.render(createElement(ControlRail, { ...(props as object), filters: { ...initialFilters, maxPrice: 11 } } as never)));
    expect(slider!.value).toBe(String(PINT_PRICE_CAPS_ASCENDING.length - 1));
    expect(slider!.getAttribute("aria-valuetext")).toBe("≤ £11.00");
    act(() => root.render(createElement(ControlRail, { ...(props as object), filters: { ...initialFilters, query: "cheapest pint up to £10" } } as never)));
    expect(slider!.getAttribute("aria-valuetext")).toBe("≤ £10.00");
    expect(Number(slider!.value)).toBe(Number(slider!.max) - 1);
    act(() => root.render(createElement(ControlRail, props)));

    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    for (const index of [0, 1, 3, 4]) {
      act(() => {
        setValue.call(slider, String(index));
        slider!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const written = onFiltersChange.mock.calls.at(-1)?.[0] as { maxPrice: number } | undefined;
      expect(written?.maxPrice).toBe(PINT_PRICE_CAPS_ASCENDING[index]?.maxPrice);
    }
    expect(onFiltersChange).toHaveBeenCalledTimes(4);
  });
});

// Review finding 4 (PR 2402): a cap that came from an old link, a saved phone
// session or the onboarding budget must be the cap every control prints. The
// rail showed "≤ £6" while a £6.25 cap still filtered the map.
describe("every cap control prints the cap the map applies", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  async function owners(): Promise<Array<[string, number]>> {
    const { seedCrawlState } = await import("@/lib/crawlSeed");
    const { validateMobileMapFilters } = await import("@/lib/mobileShell");
    return [
      ["an old link", seedCrawlState("?max=6.25").filters.maxPrice],
      ["a saved phone session", validateMobileMapFilters({ ...initialFilters, maxPrice: 6.25 })!.maxPrice],
    ];
  }

  it("applies only a shared cap, whatever figure it was handed", async () => {
    for (const [source, applied] of await owners()) {
      expect(PINT_PRICE_CAPS.map((cap) => cap.maxPrice), source).toContain(applied);
    }
  });

  it.each([
    ["Guinness in Soho under £6", "£5.99"],
    ["cheapest pint in Soho up to £10", "£10.00"],
  ])("selects only the actual limit for %s", (query, figure) => {
    const filters = { ...initialFilters, query };
    const legend = mapPriceLegend({
      kind: "default",
      renderedState: { priceBands: [{ meaning: "pint", bucket: 0 }], storyColour: null, clusterPrices: false },
    });
    const noop = () => undefined;
    const chips = renderToStaticMarkup(createElement(MapPriceFilterChips, { filters, onFiltersChange: noop, onPicked: noop }));
    const phone = renderToStaticMarkup(createElement(MobilePriceChoices, { maxPrice: pintBudgetForControls(filters), legend, onMaxPriceChange: noop }));
    for (const html of [chips, phone]) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const selected = doc.querySelectorAll('[aria-pressed="true"]');
      expect(selected).toHaveLength(1);
      expect(selected[0]?.textContent).toContain(figure);
    }
  });

  it("shares an inclusive euro limit across controls and drops it on entering a mixed view", () => {
    const pub = { lng: -6.26, lat: 53.34, address: "", curatedVenueId: "", kind: "pub" as const };
    const dublin = buildUkBasePubListModel([
      { ...pub, id: "venue-ie-n1", name: "One", currency: "EUR", listedPint: [600, "2026-12-01"] },
      { ...pub, id: "venue-ie-n2", name: "Two", currency: "EUR", listedPint: [601, "2026-12-01"] },
      { ...pub, id: "venue-ie-n3", name: "Three", currency: "EUR" },
    ], null);
    const pounds = vi.fn();
    const legend = mapPriceLegend({ kind: "default", renderedState: { priceBands: [], storyColour: null, clusterPrices: false } });
    function Controls({ base }: { base: UkBasePubListModel }) {
      const { euroBudget, model } = useLocalBeerPrices(null, base, "ready", null, null, true, pounds);
      return createElement(EuroBudgetContext, { value: euroBudget },
        createElement(MapPriceFilterChips, { filters: initialFilters, onFiltersChange: pounds, onPicked: () => {} }),
        createElement(MobilePriceChoices, { maxPrice: null, legend, onMaxPriceChange: pounds }),
        createElement("output", null, model.rows.map((row) => row.name).join()));
    }
    const show = (base: UkBasePubListModel) => act(() => root.render(createElement(Controls, { base })));
    const pick = (label: string) => act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
    const result = () => host.querySelector("output")!.textContent;
    show(dublin);
    pick("≤ €6.00");
    expect(result()).toBe("One");
    expect(host.querySelector('.mobilePriceChoicesGroup [aria-pressed="true"]')?.textContent).toBe("€6.00");
    pick("€7.00");
    expect(result()).toBe("One,Two");
    pick("Any");
    expect(result()).toBe("One,Two,Three");
    pick("€5.00");
    expect(result()).toBe("");
    show(buildUkBasePubListModel([...dublin.rows.map((row) => row.pub), { ...pub, id: "venue-uk-n4", name: "Four" }], null));
    expect(host.querySelector(".mapLayersPriceOptions")?.textContent).toContain("£6.00");
    show(dublin);
    expect(result()).toBe("One,Two,Three");
    expect(pounds).not.toHaveBeenCalled();
  });

  it("lights the one cap the map applies on the slider, the chips and the phone row", async () => {
    const { default: ControlRail } = await import("@/components/map/ControlRail");
    const noop = () => undefined;
    const legend = mapPriceLegend({
      kind: "default",
      renderedState: { priceBands: [{ meaning: "pint", bucket: 0 }], storyColour: null, clusterPrices: false },
    });
    for (const [source, applied] of await owners()) {
      const filters = { ...initialFilters, maxPrice: applied };
      const capFor = PINT_PRICE_CAPS.find((cap) => cap.maxPrice === applied);
      expect(capFor, source).toBeDefined();

      act(() =>
        root.render(
          createElement(ControlRail, {
            mode: "suggest",
            onModeChange: noop,
            filters,
            onFiltersChange: noop,
            filteredVenues: [],
            builtCount: 0,
            onClearBuilt: noop,
            onLoadCrawl: noop,
            onNearbyCrawl: noop,
            nearbyLoading: false,
            nearbyError: null,
            savedOnly: false,
            onSavedOnlyChange: noop,
          } as never),
        ),
      );
      const slider = host.querySelector<HTMLInputElement>('input[aria-label="Maximum pint price"]');
      expect(slider?.getAttribute("aria-valuetext"), source).toBe(capFor?.label);

      const chips = renderToStaticMarkup(
        createElement(MapPriceFilterChips, { filters, onFiltersChange: noop, onPicked: noop }),
      );
      expect(chips.match(/aria-pressed="true"/g)?.length, source).toBe(1);
      expect(chips, source).toContain(`${capFor?.label}</button>`);
      expect(chips, source).toMatch(new RegExp(`aria-pressed="true"><i[^>]*></i>${capFor?.label}<`));

      const phone = renderToStaticMarkup(
        createElement(MobilePriceChoices, { maxPrice: pintBudgetForControls(filters), legend, onMaxPriceChange: noop }),
      );
      expect(phone.match(/aria-pressed="true"/g)?.length, source).toBe(1);
      expect(phone, source).toContain(`aria-pressed="true">${capFor?.shortLabel}<`);
    }
  });
});

// Captain decision (PR 2402): a £5 onboarding budget snapped up to £5.50, a
// looser cap than the person asked for. A £5 cap is in the shared set now.
describe("a £5 onboarding budget", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("applies exactly £5, and the slider, the chips and the phone row light the £5 cap", async () => {
    const { default: ControlRail } = await import("@/components/map/ControlRail");
    const filters = { ...initialFilters, maxPrice: 5 };
    const noop = () => undefined;
    act(() =>
      root.render(
        createElement(ControlRail, {
          mode: "suggest",
          onModeChange: noop,
          filters,
          onFiltersChange: noop,
          filteredVenues: [],
          builtCount: 0,
          onClearBuilt: noop,
          onLoadCrawl: noop,
          onNearbyCrawl: noop,
          nearbyLoading: false,
          nearbyError: null,
          savedOnly: false,
          onSavedOnlyChange: noop,
        } as never),
      ),
    );
    const slider = host.querySelector<HTMLInputElement>('input[aria-label="Maximum pint price"]');
    expect(slider?.value).toBe("0");
    expect(slider?.getAttribute("aria-valuetext")).toBe("≤ £5.00");

    const chips = renderToStaticMarkup(
      createElement(MapPriceFilterChips, { filters, onFiltersChange: noop, onPicked: noop }),
    );
    expect(chips.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(chips).toMatch(/aria-pressed="true"><i[^>]*><\/i>≤ £5\.00</);

    const legend = mapPriceLegend({
      kind: "default",
      renderedState: { priceBands: [{ meaning: "pint", bucket: 0 }], storyColour: null, clusterPrices: false },
    });
    const phone = renderToStaticMarkup(
      createElement(MobilePriceChoices, { maxPrice: 5, legend, onMaxPriceChange: noop }),
    );
    expect(phone.match(/aria-pressed="true"/g)?.length).toBe(1);
    expect(phone).toContain('aria-pressed="true">£5.00<');
  });
});
