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
import { mergeListedDrinkLensPrices } from "@/components/map/usePourBudgetMap";
import { encodeCrawl, seedCrawlState } from "@/lib/crawlUrl";
import nonBeerListed from "@/public/data/london-nonbeer-listed.json";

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
    expect(nonBeerListed.prices.cocktail["venue-5nr401"]?.pricePence).toBe(1100);
  });

  it("loads the compact file only when a non-beer lens opens", async () => {
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ version: 2, prices: { wine: { "pub-1": { pricePence: 525, drink: "Chenin Blanc", servingSize: "125ml", sourceUrl: "https://example.com/menu", observedAt: "2026-12-01" } }, cocktail: {}, af: {}, coffee: {} } }) }));
    vi.stubGlobal("fetch", fetcher);
    function Probe({ category }: { category: "beer" | "whisky" | "wine" }) {
      const { prices } = useNonBeerListedPrices(category, "london");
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

  it("clears only the cap and keeps the selected drink lens in the URL", () => {
    const seed = seedCrawlState("?drink=wine&drinkMax=5.50");
    const query = encodeCrawl({ ...seed, drinkMaxPence: null });
    expect(new URLSearchParams(query).get("drink")).toBe("wine");
    expect(new URLSearchParams(query).has("drinkMax")).toBe(false);
    const onClear = vi.fn();
    const button = createElement(PourBudgetFilterChip, { lane: "wine", maxPence: 550, pricedCount: 42, onClear });
    host = document.createElement("div");
    root = createRoot(host);
    act(() => root?.render(button));
    expect(host.textContent).toContain(formatPourBudgetChip("wine", 550));
    act(() => host?.querySelector("button")?.click());
    expect(onClear).toHaveBeenCalledOnce();
  });
});
