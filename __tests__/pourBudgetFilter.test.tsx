// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PourBudgetFilterChip from "@/components/map/PourBudgetFilterChip";
import { useNonBeerListedPrices } from "@/components/map/useNonBeerListedPrices";
import { buildPourMapHref } from "@/lib/landingPourLinks";
import { filterVenuesByDrinkMax, formatPourBudgetChip, isDrinkBudgetCapActive, parseDrinkMaxPence } from "@/lib/pourBudgetFilter";
import { eligibleLandingNonBeerRow } from "@/lib/landingNonBeerEligibility";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import { useDrinkBudgetFilters } from "@/components/map/pubmap/useDrinkBudgetFilters";
import { filtersForMapDrinkChip } from "@/lib/mapDrinkChips";
import { applyDrinkLane } from "@/lib/drinkLanes";
import { usePourBudgetMap, mergeListedDrinkLensPrices, combinedDrinkIndexStatus } from "@/components/map/usePourBudgetMap";
import { seedCrawlState } from "@/lib/crawlSeed";
import { encodeCrawl } from "@/lib/crawlUrl";
import { selectListedPourObservations } from "@/lib/landingNonBeerEligibility";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  vi.unstubAllGlobals();
});

describe("pour budget links and filtering", () => {
  it("waits for both uncapped drink reads and preserves failed reads", () => {
    expect(combinedDrinkIndexStatus("ready", "loading", false)).toBe("loading");
    expect(combinedDrinkIndexStatus("ready", "degraded", false)).toBe("degraded");
    expect(combinedDrinkIndexStatus("loading", "ready", false)).toBe("loading");
    expect(combinedDrinkIndexStatus("ready", "ready", false)).toBe("ready");
    expect(combinedDrinkIndexStatus("ready", "idle", false)).toBe("ready");
    expect(combinedDrinkIndexStatus("degraded", "ready", true)).toBe("ready");
  });
  it("keeps the snapped ten-pence budget on all five map lanes", () => {
    for (const lane of ["beer", "wine", "cocktail", "af", "coffee"] as const) {
      const url = new URL(buildPourMapHref(lane, 755), "https://pubmaxxing.com");
      expect(url.searchParams.get(lane === "beer" ? "max" : "drinkMax")).toBe("7.60");
      if (lane !== "beer") expect(url.searchParams.get("drink")).toBe(lane === "af" ? "alcohol-free" : lane);
    }
  });

  it("parses exact ten-pence values and keeps pubs without recorded prices", () => {
    expect(parseDrinkMaxPence("5.50")).toBe(550);
    expect(parseDrinkMaxPence("5.55")).toBeNull();
    const venues = [{ id: "cheap" }, { id: "unknown" }, { id: "expensive" }];
    const prices = new Map([["cheap", 540], ["expensive", 560]]);
    expect(filterVenuesByDrinkMax(venues, prices, 550).map(({ id }) => id)).toEqual(["cheap", "unknown"]);
  });

  it("returns the original venue array when the drink cap is inactive", () => {
    const venues = [{ id: "one" }];
    expect(filterVenuesByDrinkMax(venues, new Map(), null)).toBe(venues);
  });

  it("uses the named listed serving under a cap and restores community authority without a cap", () => {
    const community = () => new Map([
      ["pub-1", { venueId: "pub-1", category: "wine" as const, categoryLabel: "Wine", priceGbp: 8, source: "community" as const }],
      ["pub-3", { venueId: "pub-3", category: "wine" as const, categoryLabel: "Wine", priceGbp: 3, source: "community" as const }],
    ]);
    const listed = new Map([["pub-1", { pricePence: 500, drink: "Chenin Blanc", servingSize: "125ml", sourceUrl: "https://example.com/menu", observedAt: "2026-12-01" }]]);
    const capped = mergeListedDrinkLensPrices(community(), listed, "wine", true);
    expect(capped.get("pub-1")).toMatchObject({ priceGbp: 5, drinkLabel: "Chenin Blanc", servingSize: "125ml", source: "listed-menu" });
    expect(capped.has("pub-3")).toBe(false);
    expect(mergeListedDrinkLensPrices(new Map(), listed, "wine").get("pub-1")).toMatchObject({ drinkLabel: "Chenin Blanc", servingSize: "125ml" });
    expect(mergeListedDrinkLensPrices(community(), listed, "wine", false).get("pub-1")).toMatchObject({ priceGbp: 8, source: "community" });
  });

  it("rejects an alcohol-free Clean R entry from the cocktail lane", () => {
    expect(eligibleLandingNonBeerRow({
      lane: "cocktail",
      drink: "Zesty and refreshing Clean Co Clean R with Mexican lime, Moroccan mint and soda",
      isNonAlcoholicDrink: isNonAlcoholicDrink("Zesty and refreshing Clean Co Clean R with Mexican lime, Moroccan mint and soda"),
      priceGbp: 6,
      borough: "Camden",
    })).toBeNull();
  });

  it("keeps a £10.00 drink cap active", () => {
    expect(isDrinkBudgetCapActive(1000)).toBe(true);
  });

  it("uses the latest cocktail menu reading before choosing its lowest price", () => {
    const rows = [
      { venueId: "pub-1", category: "cocktail", standing: "listed", drinkLabel: "Negroni", priceGbp: 9, sourceUrl: "https://example.com/menu", observedAt: "2026-12-01T10:00:00Z" },
      { venueId: "pub-1", category: "cocktail", standing: "listed", drinkLabel: "Negroni", priceGbp: 11, sourceUrl: "https://example.com/menu", observedAt: "2026-12-01T15:00:00Z" },
    ] as UkPriceBundleRow[];
    const pick = (list: UkPriceBundleRow[]) =>
      selectListedPourObservations(list, new Map([["pub-1", { borough: "Camden" }]]), () => true).cocktail["pub-1"]?.pricePence;
    expect(pick(rows)).toBe(1100);
    const sameReading = (drinkLabel: string, priceGbp: number) => ({ ...rows[1], drinkLabel, priceGbp }) as UkPriceBundleRow;
    expect(pick([...rows, sameReading("Negroni", 10)])).toBe(1100);
    expect(pick([...rows, sameReading("Spritz", 10)])).toBe(1000);
    const column = (priceColumn: number, priceGbp: number) => ({ ...rows[1], drinkLabel: "Negroni", priceGbp, priceColumn }) as UkPriceBundleRow;
    expect(pick([...rows, column(1, 13), column(2, 9)])).toBe(900);
  });

  it("uses the selected soft drink menu price and keeps community prices category-wide", async () => {
    const venueId = "bar-gordons-wine-bar";
    const water = { pricePence: 150, drink: "Still/Sparkling Water", servingSize: "250ml", sourceUrl: "https://www.gordonswinebar.com/wine-food/", observedAt: "2026-12-15" };
    const softDrinks = {
      [venueId]: [{ ...water, pricePence: 300, servingSize: "750ml" }, water],
      cola: [{ ...water, pricePence: 250, drink: "Pepsi Max" }],
      tied: [{ ...water, drink: "Diet Coke" }, { ...water, drink: "Coke Zero" }],
    };
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ version: 2, prices: { wine: {}, cocktail: {}, af: {}, coffee: {}, softDrinks } }) }));
    vi.stubGlobal("fetch", fetcher);
    const rows = new Map([[venueId, [{ venueId, drinkCategory: "soft-drink" as const, priceGbp: 4.2,
      submittedAt: Date.now(), corroborations: 3, source: "community" as const }]]]);
    let controls!: ReturnType<typeof usePourBudgetMap>;
    function Probe({ sub, city }: { sub: string; city: string }) {
      const { filters } = seedCrawlState(`?drink=soft-drink&sub=${sub}&sel=${venueId}`);
      controls = usePourBudgetMap("soft-drink", rows, null, {
        cityId: city, activeLane: "soft-drink", drinkSubtype: filters.drinkSubtype,
        maxPrice: Infinity, experienceLensActive: false, setDrinkMaxPence: vi.fn(), setFilters: vi.fn(),
      });
      return null;
    }
    host = document.createElement("div");
    root = createRoot(host);
    const show = async (sub: string, city = "london") => act(async () => root?.render(createElement(Probe, { sub, city })));
    await show("");
    expect(fetcher).not.toHaveBeenCalled();
    expect(controls.drinkLensPrices?.get(venueId)).toMatchObject({ source: "community", priceGbp: 4.2 });
    await show("soft-drink-still-water");
    expect(controls.drinkLensPrices?.get(venueId)).toMatchObject({
      source: "listed-menu", priceGbp: 1.5, drinkLabel: water.drink, servingSize: water.servingSize,
      sourceUrl: water.sourceUrl, observedAt: water.observedAt,
    });
    expect(controls.drinkLensPrices?.has("cola")).toBe(false);
    expect(controls.budgetLane).toBeNull();
    await show("soft-drink-pepsi-max");
    expect(controls.drinkLensPrices?.get("cola")?.drinkLabel).toBe("Pepsi Max");
    expect(controls.drinkLensPrices?.has("tied")).toBe(false);
    expect(controls.drinkLensPrices?.has(venueId)).toBe(false);
    await show("soft-drink-zero-sugar-cola");
    expect(controls.drinkLensPrices?.get("cola")?.priceGbp).toBe(2.5);
    expect(controls.drinkLensPrices?.has(venueId)).toBe(false);
    await show("soft-drink-lucia-special");
    expect(controls.drinkLensPrices?.has("cola")).toBe(false);
    expect(controls.drinkLensPrices?.get("tied")?.drinkLabel).toBe("Coke Zero");
    await show("");
    expect(controls.drinkLensPrices?.get(venueId)?.source).toBe("community");
    await show("soft-drink-tea", "manchester");
    expect(controls.drinkLensPrices?.size).toBe(0);
    await show("", "manchester");
    expect(controls.drinkLensPrices?.get(venueId)?.source).toBe("community");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("loads the compact file only when a non-beer lens opens", async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ version: 2, prices: { wine: { "pub-1": { pricePence: 525, drink: "Chenin Blanc", servingSize: "125ml", sourceUrl: "https://example.com/menu", observedAt: "2026-12-01" } }, cocktail: {}, af: {}, coffee: {} } }) }));
    vi.stubGlobal("fetch", fetcher);
    function Probe({ category }: { category: "beer" | "whisky" | "wine" | "soft-drink" }) {
      const { prices } = useNonBeerListedPrices(category, "london", "soft-drink-still-water");
      return createElement("output", null, prices.get("pub-1")?.pricePence ?? "none");
    }
    host = document.createElement("div");
    root = createRoot(host);
    await act(async () => { root?.render(createElement(Probe, { category: "beer" })); });
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => { root?.render(createElement(Probe, { category: "whisky" })); });
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => { root?.render(createElement(Probe, { category: "wine" })); });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(host.textContent).toBe("525");
    // A cached index from before soft drinks must never lend another drink's price.
    await act(async () => { root?.render(createElement(Probe, { category: "soft-drink" })); });
    expect(host.textContent).toBe("none");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("loads London prices only in London and retries after a drink change", async () => {
    const fetcher = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ ok: true, json: async () => ({ version: 2, prices: { wine: { "pub-1": { pricePence: 525, drink: "Chenin Blanc", servingSize: "125ml", sourceUrl: "https://example.com/menu", observedAt: "2026-12-01" } }, cocktail: {}, af: {}, coffee: {} } }) });
    vi.stubGlobal("fetch", fetcher);
    function Probe({ category, city }: { category: "beer" | "wine"; city: string }) {
      const { prices, status } = useNonBeerListedPrices(category, city);
      return createElement("output", null, `${status}:${prices.get("pub-1")?.pricePence ?? "none"}`);
    }
    host = document.createElement("div");
    root = createRoot(host);
    await act(async () => { root?.render(createElement(Probe, { category: "wine", city: "manchester" })); });
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => { root?.render(createElement(Probe, { category: "wine", city: "london" })); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(host.textContent).toBe("degraded:none");
    await act(async () => { root?.render(createElement(Probe, { category: "beer", city: "london" })); });
    await act(async () => { root?.render(createElement(Probe, { category: "wine", city: "london" })); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("ready:525");
  });

  it("clears a cap through chip and panel lane writes and ignores it outside London", async () => {
    let controls!: ReturnType<typeof useDrinkBudgetFilters>;
    function Probe({ city }: { city: string }) {
      controls = useDrinkBudgetFilters(() => seedCrawlState("?drink=wine").filters, 500, city);
      return null;
    }
    host = document.createElement("div");
    root = createRoot(host);
    await act(async () => root?.render(createElement(Probe, { city: "london" })));
    expect(controls.drinkMaxPence).toBe(500);
    act(() => controls.setFilters((current) => filtersForMapDrinkChip(current, "pints")));
    act(() => controls.setFilters((current) => filtersForMapDrinkChip(current, "wine")));
    expect(controls.drinkMaxPence).toBeNull();
    act(() => controls.setDrinkMaxPence(500));
    act(() => controls.setFilters((current) => applyDrinkLane(current, "coffee")));
    expect(controls.drinkMaxPence).toBeNull();
    act(() => controls.setDrinkMaxPence(500));
    await act(async () => root?.render(createElement(Probe, { city: "manchester" })));
    expect(controls.drinkMaxPence).toBeNull();
    await act(async () => root?.render(createElement(Probe, { city: "london" })));
    expect(controls.drinkMaxPence).toBeNull();
  });

  it("retries a failed listed read without losing the drink or cap and resets its status", async () => {
    let settle!: (value: unknown) => void;
    const fetcher = vi.fn().mockRejectedValueOnce(new Error("offline")).mockImplementation(() => new Promise((resolve) => { settle = resolve; }));
    vi.stubGlobal("fetch", fetcher);
    let controls!: ReturnType<typeof usePourBudgetMap>;
    function Probe() {
      controls = usePourBudgetMap("wine", new Map(), 500, { cityId: "london", activeLane: "wine", maxPrice: Infinity, experienceLensActive: false, setDrinkMaxPence: vi.fn(), setFilters: vi.fn() });
      return createElement(PourBudgetFilterChip, { lane: controls.budgetLane!, maxPence: controls.activeBudgetPence, readStatus: controls.budgetReadStatus, onRetry: controls.retry, onClear: vi.fn() });
    }
    host = document.createElement("div");
    root = createRoot(host);
    await act(async () => root?.render(createElement(Probe)));
    expect(host.textContent).toContain("Prices unavailable");
    expect(host.querySelector("button button")).toBeNull();
    const chipWrap = host.querySelector(".pourBudgetFilterChipWrap");
    const status = host.querySelector('[role="status"]');
    const retry = host.querySelector<HTMLButtonElement>('[aria-label="Retry listed drink prices"]');
    expect(status?.parentElement).toBe(chipWrap);
    expect(retry).not.toBeNull();
    await act(async () => host?.querySelector<HTMLButtonElement>('[aria-label="Retry listed drink prices"]')?.click());
    expect(host.textContent).toContain("Loading prices");
    expect(host.textContent).not.toContain("unavailable");
    expect(status?.textContent).toBe("Loading prices…");
    expect(host.querySelector('[aria-label="Retry listed drink prices"]')).toBeNull();
    expect(chipWrap?.children.length).toBe(2);
    expect(controls.activeBudgetPence).toBe(500);
    expect(controls.budgetLane).toBe("wine");
    await act(async () => settle({ ok: true, json: async () => ({ version: 2, prices: { wine: {}, cocktail: {}, af: {}, coffee: {} } }) }));
    expect(controls.budgetReadStatus).toBe("ready");
    expect(host.querySelector('[role="status"]')).toBe(status);
    expect(host.querySelector('[aria-label="Retry listed drink prices"]')).toBeNull();
    expect(chipWrap?.children.length).toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(host.textContent).not.toContain("priced here");
  });

  it("never filters an unnamed community category against a London cap outside London", async () => {
    let controls!: ReturnType<typeof usePourBudgetMap>;
    vi.stubGlobal("fetch", vi.fn());
    function Probe() {
      controls = usePourBudgetMap("wine", new Map(), 500, { cityId: "manchester", activeLane: "wine", maxPrice: Infinity, experienceLensActive: false, setDrinkMaxPence: vi.fn(), setFilters: vi.fn() });
      return null;
    }
    host = document.createElement("div");
    root = createRoot(host);
    await act(async () => root?.render(createElement(Probe)));
    const venues = [{ id: "pub-1" }];
    expect(controls.capActive).toBe(false);
    expect(controls.filterVenues(venues)).toBe(venues);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("clears only the cap and keeps the selected drink lens in the URL", () => {
    const seed = seedCrawlState("?drink=wine&drinkMax=5.50");
    const query = encodeCrawl({ ...seed, drinkMaxPence: null });
    expect(new URLSearchParams(query).get("drink")).toBe("wine");
    expect(new URLSearchParams(query).has("drinkMax")).toBe(false);
    const onClear = vi.fn();
    const button = createElement(PourBudgetFilterChip, { lane: "wine", maxPence: 550, onClear });
    host = document.createElement("div");
    root = createRoot(host);
    act(() => root?.render(button));
    expect(host.textContent).toContain(formatPourBudgetChip("wine", 550));
    act(() => host?.querySelector("button")?.click());
    expect(onClear).toHaveBeenCalledOnce();
  });
});
