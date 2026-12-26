// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNonBeerListedPrices } from "@/components/map/useNonBeerListedPrices";
import { filterVenuesByDrinkMax, parseDrinkMaxPence } from "@/lib/pourBudgetFilter";
import { eligibleLandingNonBeerRow } from "@/lib/landingNonBeerEligibility";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import { usePourBudgetMap, mergeListedDrinkLensPrices } from "@/components/map/usePourBudgetMap";
import { seedCrawlState } from "@/lib/crawlSeed";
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
  it("only applies a named beer limit to a list of that beer", async () => {
    function Budget({ query, named }: { query: string; named: boolean }) {
      const { activeBudgetPence } = usePourBudgetMap(null, new Map(), null, {
        cityId: named ? "london" : "sheffield", activeLane: "beer", drinkSubtype: "", query,
        namedBeer: named ? { id: "guinness", label: "Guinness", prices: new Map(), status: "ready", retry: vi.fn() } : null,
        maxPrice: Infinity, experienceLensActive: false, setDrinkMaxPence: vi.fn(), setFilters: vi.fn(),
      });
      return createElement("output", {}, String(activeBudgetPence));
    }
    host = document.createElement("div");
    root = createRoot(host);
    const show = async (query: string, named = false) => {
      await act(async () => root?.render(createElement(Budget, { query, named })));
      return host?.textContent;
    };
    expect(await show("cheapest pint under £5")).toBe("499");
    expect(await show("Guinness under £5")).toBe("null");
    expect(await show("Guinness under £5", true)).toBe("499");
  });

  it("parses exact ten-pence values and keeps pubs without recorded prices", () => {
    expect(parseDrinkMaxPence("5.50")).toBe(550);
    expect(parseDrinkMaxPence("5.55")).toBeNull();
    const venues = [{ id: "cheap" }, { id: "unknown" }, { id: "expensive" }];
    const prices = new Map([["cheap", 540], ["expensive", 560]]);
    expect(filterVenuesByDrinkMax(venues, prices, 550).map(({ id }) => id)).toEqual(["cheap", "unknown"]);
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
});
