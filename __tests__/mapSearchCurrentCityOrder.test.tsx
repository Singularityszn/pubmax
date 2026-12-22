// @vitest-environment jsdom

import { act, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MapSearchIndex } from "@/lib/mapSearchIndex";
import type { Venue } from "@/lib/venues";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const SEARCH_INDEX = {
  cities: [
    { id: "london", name: "London" },
    { id: "manchester", name: "Manchester" },
  ],
  venues: [
    {
      id: "venue-mcr-black-friar",
      name: "The Black Friar",
      area: "Salford",
      cityId: "manchester",
      venueKind: "bar",
    },
    {
      id: "venue-london-blackfriar",
      name: "The Blackfriar",
      area: "City of London",
      cityId: "london",
    },
  ],
} satisfies MapSearchIndex;

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/mapSearchIndexLoader", () => ({
  isCompleteMapSearchIndex: () => true,
  loadMapSearchIndex: vi.fn(() => Promise.resolve(SEARCH_INDEX)),
}));

import MapSearchSuggest from "@/components/map/MapSearchSuggest";
import { loadMapSearchIndex } from "@/lib/mapSearchIndexLoader";

let container: HTMLDivElement;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  vi.clearAllMocks();
});

function londonVenue(): Venue {
  return {
    id: "venue-london-blackfriar",
    name: "The Blackfriar",
    kind: "pub",
    latitude: 51.5116,
    longitude: -0.1042,
    primaryBorough: "City of London",
    cheapestPrice: 6.5,
    latestContributorPrice: null,
  } as Venue;
}

describe("Map search current-city priority", () => {
  it.each(["Enter", "tap"])("keeps the pub I picked when a better match arrives before %s", async (action) => {
    const index = Promise.withResolvers<MapSearchIndex>();
    vi.mocked(loadMapSearchIndex).mockReturnValueOnce(index.promise);
    const onSelectVenue = vi.fn();
    const chosen = { ...londonVenue(), name: "Blackfriar Arms", id: "chosen" };
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", cityId: "london", query: "Blackfriar", onQueryChange: () => {},
        venues: [chosen], localities: [], userLocation: null, mapCenter: [-0.1, 51.5], placeholder: "Search",
        onSelectVenue, onFlyToArea: () => {},
      }));
    });
    const input = container.querySelector("input")!;
    const first = () => container.querySelector<HTMLElement>("[data-venue-id]")!;
    expect(first().dataset.venueId).toBe("chosen");
    const press = (key: string) => act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
    if (action === "Enter") press("ArrowDown");
    else act(() => { first().dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    await act(async () => index.resolve(SEARCH_INDEX));
    await act(async () => vi.dynamicImportSettled());
    expect(input.getAttribute("aria-busy")).toBe("false");
    if (action === "Enter") {
      expect(first().dataset.venueId).toBe("venue-london-blackfriar");
      expect(document.getElementById(input.getAttribute("aria-activedescendant")!)?.dataset.venueId).toBe("chosen");
      press("Enter");
    } else {
      expect(first().dataset.venueId).toBe("chosen");
      act(() => first().click());
    }
    expect(onSelectVenue.mock.calls).toEqual([["chosen"]]);
  });

  it("opens the new pub when Enter arrives before its suggestions", async () => {
    vi.mocked(loadMapSearchIndex).mockResolvedValueOnce({ cities: [], venues: [] });
    const onSelectVenue = vi.fn();
    const venues = [londonVenue(), { ...londonVenue(), name: "The Riverside Arms", id: "riverside" }];
    container = document.createElement("div");
    document.body.append(container);
    const renderQuery = (query: string) => root!.render(createElement(MapSearchSuggest, {
      id: "map-search", mode: "overlay", cityId: "london", query, onQueryChange: () => {},
      venues, localities: [], userLocation: null, mapCenter: [-0.1, 51.5], placeholder: "Search",
      onSelectVenue, onFlyToArea: () => {},
    }));
    await act(async () => {
      root = createRoot(container);
      renderQuery("Blackfriar");
    });
    const input = container.querySelector("input")!;
    await act(async () => {
      flushSync(() => renderQuery("Riverside"));
      expect(input.value).toBe("Riverside");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await act(async () => vi.dynamicImportSettled());
    expect(onSelectVenue.mock.calls).toEqual([["riverside"]]);
  });

  it("uses the selected drink for both map and index results and keeps a labelled pint as fallback", async () => {
    const venue = { ...londonVenue(), id: "priced", name: "The Riverside Arms", cheapestPrice: 5.2 };
    const other = { ...venue, id: "fallback", name: "Riverside Inn" };
    vi.mocked(loadMapSearchIndex).mockResolvedValueOnce({
      cities: [],
      venues: [{ id: "indexed", name: "Riverside House", cityId: "london", area: "Soho" }],
    });
    const drink = { category: "wine", categoryLabel: "Wine", source: "listed-menu", servingSize: "125ml" } as const;
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "overlay", cityId: "london", query: "Riverside", drinkCategory: "wine",
        drinkPrices: new Map([
          ["priced", { ...drink, venueId: "priced", priceGbp: 4.1, drinkLabel: "Merlot" }],
          ["indexed", { ...drink, venueId: "indexed", priceGbp: 3.8, drinkLabel: "Rosé" }],
        ]),
        onQueryChange: () => {}, venues: [venue, other], localities: [], userLocation: null,
        mapCenter: [-0.1, 51.5], placeholder: "Search", onSelectVenue: () => {}, onFlyToArea: () => {},
      }));
      await Promise.resolve();
    });
    const price = (id: string) => container.querySelector(`[data-venue-id="${id}"] .mapSearchSuggestPrice`)?.textContent;
    expect(price("priced")).toBe("£4.10 Merlot, 125ml");
    expect(price("indexed")).toBe("£3.80 Rosé, 125ml");
    expect(price("fallback")).toBe("£5.20 Pint");
  });
  it.each(["beer", "wine"])("uses known prices before the index limit only in Pints: %s", async (drinkCategory) => {
    vi.mocked(loadMapSearchIndex).mockResolvedValueOnce({
      cities: [],
      venues: [
        ...Array.from({ length: 15 }, (_, index) => ({
          id: `unpriced-${index}`, name: `Alpha ${String(index).padStart(2, "0")}`,
          cityId: "london" as const, area: "Reviewland", venueKind: "pub" as const,
        })),
        { id: "known-priced", name: "Zulu", cityId: "london", area: "Reviewland", venueKind: "pub" },
      ],
    });
    container = document.createElement("div");
    document.body.append(container);
    const props = {
      id: "map-search", mode: "overlay" as const, cityId: "london" as const,
      query: "Reviewland", drinkCategory, onQueryChange: vi.fn(),
      localities: [], userLocation: null, mapCenter: [-0.1042, 51.5] as [number, number],
      placeholder: "Search the map", onSelectVenue: vi.fn(), onFlyToArea: vi.fn(),
    };
    const priced = { ...londonVenue(), id: "known-priced", name: "Zulu", locality: "Reviewland",
      cheapestPrice: null, latestContributorPrice: 4.7 };
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, { ...props, venues: [priced] }));
      await Promise.resolve();
      await Promise.resolve();
    });
    const firstOption = () => container.querySelector<HTMLElement>('[role="group"][aria-label="Venues"] [data-venue-id]');
    expect(firstOption()?.dataset.venueId).toBe(drinkCategory === "beer" ? "known-priced" : "unpriced-0");
    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(input.getAttribute("aria-activedescendant")).toBe(firstOption()?.id);

    await act(async () => root!.render(createElement(MapSearchSuggest, {
      ...props, venues: [{ ...priced, latestContributorPrice: null }],
    })));
    expect(firstOption()?.dataset.venueId).toBe("unpriced-0");
  });

  it.each([
    { drinkCategory: "beer", loadedId: "priced", expected: ["priced", "unpriced", "area-only"] },
    { drinkCategory: "beer", loadedId: "unpriced", expected: ["priced", "unpriced", "area-only"] },
    { drinkCategory: "wine", loadedId: "priced", expected: ["priced", "unpriced", "area-only"] },
    { drinkCategory: "wine", loadedId: "unpriced", expected: ["unpriced", "priced", "area-only"] },
  ])("keeps Riverside name matches ahead of Side discovery: $drinkCategory / $loadedId", async ({ drinkCategory, loadedId, expected }) => {
    const venues: Venue[] = [
      { ...londonVenue(), id: "priced", name: "The Riverside Arms", latitude: 51.52, cheapestPrice: 5.2 },
      { ...londonVenue(), id: "unpriced", name: "East Riverside Inn", latitude: 51.5, locality: "Side", cheapestPrice: null },
    ];
    const index: MapSearchIndex = {
      cities: [],
      venues: [
        { id: "priced", name: "The Riverside Arms", cityId: "london", area: "Westminster", venueKind: "pub", pintPrice: 5.2 },
        { id: "unpriced", name: "East Riverside Inn", cityId: "london", area: "Side", venueKind: "pub" },
        { id: "area-only", name: "A Tavern", cityId: "london", area: "Side", venueKind: "pub", pintPrice: 4 },
      ],
    };
    vi.mocked(loadMapSearchIndex).mockResolvedValueOnce(index);
    const onSelectVenue = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    const props = {
      id: "map-search", mode: "overlay" as const, cityId: "london" as const, query: "side", drinkCategory,
      onQueryChange: vi.fn(), localities: [], userLocation: null, mapCenter: [-0.1042, 51.5] as [number, number],
      placeholder: "Search the map", onSelectVenue, onFlyToArea: vi.fn(),
    };
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, { ...props, venues: venues.filter((venue) => venue.id === loadedId) }));
      await Promise.resolve();
      await Promise.resolve();
    });
    const options = [...container.querySelectorAll<HTMLElement>('[role="group"][aria-label="Venues"] [data-venue-id]')];
    expect(options.map((option) => option.dataset.venueId)).toEqual(expected);
    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
    for (const option of options) {
      act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
      act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    }
    expect(onSelectVenue.mock.calls).toEqual(expected.map((id) => id === loadedId ? [id] : [id, "london"]));

    await act(async () => root!.render(createElement(MapSearchSuggest, { ...props, venues })));
    const loadedOrder = drinkCategory === "beer" ? ["priced", "unpriced", "area-only"] : ["unpriced", "priced", "area-only"];
    expect([...container.querySelectorAll<HTMLElement>('[role="group"][aria-label="Venues"] [data-venue-id]')]
      .map((option) => option.dataset.venueId)).toEqual(loadedOrder);
  });

  it.each([
    { drinkCategory: "beer", expected: ["exact", "label-prefix", "word-prefix", "substring", "area-only"] },
    { drinkCategory: "wine", expected: ["exact", "label-prefix", "word-prefix", "substring", "area-only"] },
  ])("shares name tiers across rendered and keyboard order in $drinkCategory", async ({ drinkCategory, expected }) => {
    vi.mocked(loadMapSearchIndex).mockResolvedValueOnce({ cities: [], venues: [
      { id: "area-only", name: "A Tavern", cityId: "london", area: "Side", venueKind: "pub", pintPrice: 4 },
      { id: "substring", name: "Riverside", cityId: "london", area: "Side", venueKind: "pub", pintPrice: 5 },
      { id: "word-prefix", name: "The Side Arms", cityId: "london", area: "Westminster", venueKind: "pub", pintPrice: 5 },
      { id: "label-prefix", name: "Side House", cityId: "london", area: "Westminster", venueKind: "pub", pintPrice: 5 },
      { id: "exact", name: "Side", cityId: "london", area: "Westminster", venueKind: "pub", pintPrice: 5 },
    ] });
    const onSelectVenue = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "overlay", cityId: "london", query: "side", drinkCategory,
        venues: [{ ...londonVenue(), id: "substring", name: "Riverside", locality: "Side", cheapestPrice: 5 }],
        onQueryChange: vi.fn(), localities: [], userLocation: null, mapCenter: [-0.1042, 51.5],
        placeholder: "Search the map", onSelectVenue, onFlyToArea: vi.fn(),
      }));
      await Promise.resolve();
      await Promise.resolve();
    });
    const options = [...container.querySelectorAll<HTMLElement>('[role="group"][aria-label="Venues"] [data-venue-id]')];
    expect(options.map((option) => option.dataset.venueId)).toEqual(expected);
    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
    for (const option of options) {
      act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
      act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    }
    expect(onSelectVenue.mock.calls).toEqual(expected.map((id) => id === "substring" ? [id] : [id, "london"]));
  });

  it.each([
    { query: "The Blackfriar", indexedName: "The Blackfriar", drinkCategory: "", expected: "indexed" },
    { query: "The Blackfriar", indexedName: "The Blackfriar", drinkCategory: "wine", expected: "indexed" },
    { query: "The Blackfriar", indexedName: "The Blackfriar Inn", drinkCategory: "", expected: "indexed" },
    { query: "The Blackfriar", indexedName: "The Blackfriar Inn", drinkCategory: "wine", expected: "loaded" },
  ])("ranks loaded and indexed matches together: $indexedName / $drinkCategory", async ({ query, indexedName, drinkCategory, expected }) => {
    const index = {
      cities: SEARCH_INDEX.cities,
      venues: [{ id: "indexed", name: indexedName, cityId: "london", area: "City of London", venueKind: "pub", pintPrice: 4.7 }],
    } as MapSearchIndex;
    vi.mocked(loadMapSearchIndex).mockResolvedValueOnce(index);
    const onSelectVenue = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "overlay", cityId: "london", query, drinkCategory,
        onQueryChange: vi.fn(), venues: [{ ...londonVenue(), id: "loaded", name: "The Blackfriar Kitchen", kind: "restaurant" }],
        localities: [], userLocation: null, mapCenter: [-0.1276, 51.5072],
        placeholder: "Search the map", onSelectVenue, onFlyToArea: vi.fn(),
      }));
      await Promise.resolve();
      await Promise.resolve();
    });
    const options = [...container.querySelectorAll<HTMLElement>('[role="group"][aria-label="Venues"] [data-venue-id]')];
    expect(options.map((option) => option.dataset.venueId)).toEqual(expected === "indexed" ? ["indexed", "loaded"] : ["loaded", "indexed"]);
    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(input.getAttribute("aria-activedescendant")).toBe(options[0]!.id);
    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(onSelectVenue).toHaveBeenCalledWith(...(expected === "indexed" ? ["indexed", "london"] : ["loaded"]));
  });

  it.each([
    { drinkCategory: "", expected: ["george-iv", "indexed-george", "george-dragon"] },
    { drinkCategory: "beer", expected: ["george-iv", "indexed-george", "george-dragon"] },
    { drinkCategory: "wine", expected: ["george-iv", "george-dragon", "indexed-george"] },
    { drinkCategory: "cider", expected: ["george-iv", "george-dragon", "indexed-george"] },
    { drinkCategory: "spirits", expected: ["george-iv", "george-dragon", "indexed-george"] },
  ])("preserves loaded $drinkCategory order before and after the index arrives", async ({ drinkCategory, expected }) => {
    let resolveIndex!: (index: MapSearchIndex) => void;
    vi.mocked(loadMapSearchIndex).mockReturnValueOnce(new Promise((resolve) => {
      resolveIndex = resolve;
    }));
    const onSelectVenue = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "overlay", cityId: "london", query: "geor", drinkCategory,
        onQueryChange: vi.fn(),
        venues: [
          { ...londonVenue(), id: "george-iv", name: "The George IV", latitude: 51.5147, longitude: -0.12 },
          { ...londonVenue(), id: "george-dragon", name: "George and Dragon, Fitzrovia", latitude: 51.52, longitude: -0.14, cheapestPrice: null },
        ],
        localities: [], userLocation: null, mapCenter: [-0.12, 51.5147],
        placeholder: "Search the map", onSelectVenue, onFlyToArea: vi.fn(),
      }));
    });
    const venueOptions = () => [...container.querySelectorAll<HTMLElement>(
      '[role="group"][aria-label="Venues"] [data-venue-id]',
    )];
    expect(venueOptions().map((option) => option.dataset.venueId)).toEqual(["george-iv", "george-dragon"]);

    await act(async () => {
      resolveIndex({
        cities: SEARCH_INDEX.cities,
        venues: [{ id: "indexed-george", name: "George Street Arms", cityId: "london", area: "Westminster", venueKind: "pub", pintPrice: 4.7 }],
      });
    });
    const options = venueOptions();
    expect(options.map((option) => option.dataset.venueId)).toEqual(expected);

    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
    for (const option of options) {
      act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
      act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    }
    expect(onSelectVenue.mock.calls).toEqual(expected.map((id) =>
      id === "indexed-george" ? [id, "london"] : [id],
    ));
  });

  it("exposes visible venues as options in the combobox listbox", async () => {
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "overlay", cityId: "london", query: "Blackfriar",
        onQueryChange: vi.fn(), venues: [londonVenue()], localities: [],
        userLocation: null, mapCenter: [-0.1276, 51.5072], placeholder: "Search the map",
        onSelectVenue: vi.fn(), onFlyToArea: vi.fn(),
      }));
      await Promise.resolve();
      await Promise.resolve();
    });
    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
    const listbox = document.getElementById(input.getAttribute("aria-controls")!)!;
    expect(listbox.getAttribute("role")).toBe("listbox");
    const options = [...listbox.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.some((option) => option.textContent?.includes("The Blackfriar"))).toBe(true);
    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(listbox.contains(document.getElementById(input.getAttribute("aria-activedescendant")!))).toBe(true);
  });

  it("selects the current Map venue before a cross-city name match", async () => {
    const onSelectVenue = vi.fn();
    container = document.createElement("div");
    document.body.append(container);

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(MapSearchSuggest, {
          id: "map-search",
          mode: "overlay",
          cityId: "london",
          query: "The Blackfriar",
          onQueryChange: vi.fn(),
          venues: [londonVenue()],
          localities: [],
          userLocation: null,
          mapCenter: [-0.1276, 51.5072],
          placeholder: "Search the map",
          onSelectVenue,
          onFlyToArea: vi.fn(),
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const groups = [...container.querySelectorAll<HTMLElement>('[role="group"]')]
      .map((group) => group.getAttribute("aria-label"));
    expect(groups.indexOf("Venues")).toBeLessThan(
      groups.indexOf("Venues across city maps"),
    );
    const crossCityIds = [...container.querySelectorAll<HTMLElement>(
      '[role="group"][aria-label="Venues across city maps"] [data-venue-id]',
    )].map((row) => row.dataset.venueId);
    expect(crossCityIds).toEqual(["venue-mcr-black-friar"]);

    const input = container.querySelector<HTMLInputElement>('[role="combobox"]');
    expect(input).not.toBeNull();
    act(() => {
      input!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });

    const localOption = container.querySelector<HTMLElement>(
      '[role="group"][aria-label="Venues"] [data-venue-id="venue-london-blackfriar"]',
    );
    expect(localOption).not.toBeNull();
    expect(input!.getAttribute("aria-activedescendant")).toBe(localOption!.id);
    expect(localOption!.getAttribute("aria-selected")).toBe("true");

    act(() => {
      input!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });

    expect(onSelectVenue).toHaveBeenCalledTimes(1);
    expect(onSelectVenue).toHaveBeenCalledWith("venue-london-blackfriar");
  });

  it("lists a pub of this city the map has not loaded in Venues, not across city maps", async () => {
    const onSelectVenue = vi.fn();
    container = document.createElement("div");
    document.body.append(container);

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(MapSearchSuggest, {
          id: "map-search",
          mode: "overlay",
          cityId: "london",
          query: "The Blackfriar",
          onQueryChange: vi.fn(),
          // The opening viewport's shards: the City of London is not among them.
          venues: [],
          localities: [],
          userLocation: null,
          mapCenter: [-0.1276, 51.5072],
          placeholder: "Search the map",
          onSelectVenue,
          onFlyToArea: vi.fn(),
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const venueIds = [...container.querySelectorAll<HTMLElement>(
      '[role="group"][aria-label="Venues"] [data-venue-id]',
    )].map((row) => row.dataset.venueId);
    expect(venueIds).toEqual(["venue-london-blackfriar"]);
    const localKind = container.querySelector<HTMLElement>(
      '[data-venue-id="venue-london-blackfriar"] .mapSearchSuggestBorough',
    );
    expect(localKind?.textContent).toBe("Pub");
    const crossCityKind = container.querySelector<HTMLElement>(
      '[data-venue-id="venue-mcr-black-friar"] .mapSearchSuggestBorough',
    );
    expect(crossCityKind?.textContent).toBe("Bar");
    const crossCityIds = [...container.querySelectorAll<HTMLElement>(
      '[role="group"][aria-label="Venues across city maps"] [data-venue-id]',
    )].map((row) => row.dataset.venueId);
    expect(crossCityIds).toEqual(["venue-mcr-black-friar"]);

    const input = container.querySelector<HTMLInputElement>('[role="combobox"]');
    act(() => {
      input!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
    });
    const londonOption = container.querySelector<HTMLElement>(
      '[role="group"][aria-label="Venues"] [data-venue-id="venue-london-blackfriar"]',
    );
    expect(input!.getAttribute("aria-activedescendant")).toBe(londonOption!.id);
    act(() => {
      input!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(onSelectVenue).toHaveBeenCalledWith("venue-london-blackfriar", "london");
  });
});
