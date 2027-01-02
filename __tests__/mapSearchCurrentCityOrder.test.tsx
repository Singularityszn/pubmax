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
  vi.useRealTimers();
  vi.unstubAllGlobals();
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
  it("opens the named club menu without selecting a pub or replacing a plan", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ nationalStatus: "ready", nationalPubs: [] })));
    const onSelectVenue = vi.fn();
    const leaveMap = vi.fn(() => false);
    container = document.createElement("div");
    document.body.append(container);
    const search = (query: string, cityId: "london" | "manchester" = "london") =>
      root!.render(createElement(MapSearchSuggest, {
        id: "map-search", cityId, query, onQueryChange: vi.fn(), venues: [], localities: [],
        userLocation: null, mapCenter: [-0.1, 51.5], placeholder: "Search",
        onSelectVenue, onSelectUkBasePub: vi.fn(), onFlyToArea: vi.fn(), leaveMap,
      }));
    await act(async () => {
      root = createRoot(container);
      search("National Liberal Club");
    });
    await act(async () => { await vi.dynamicImportSettled(); });
    const matches = () => [...container.querySelectorAll<HTMLElement>("[data-place-menu]")];
    expect(matches().map((el) => el.dataset.placeMenu)).toEqual(["venue-osm-w369231406"]);
    expect(matches()[0]?.textContent).toContain("Club");
    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(leaveMap).toHaveBeenCalledExactlyOnceWith("National Liberal Club", expect.any(Function));
    expect(input.getAttribute("aria-busy")).toBe("false");
    leaveMap.mockClear();
    await act(async () => matches()[0]!.click());
    expect(leaveMap).toHaveBeenCalledWith("National Liberal Club", expect.any(Function));
    expect(onSelectVenue).not.toHaveBeenCalled();
    await act(async () => search("Urban Social"));
    expect(matches()).toHaveLength(2);
    expect(container.textContent).toContain("Mare Street");
    expect(container.textContent).toContain("Upper Street");
    await act(async () => search("Urban Social", "manchester"));
    expect(matches()).toHaveLength(0);
    await act(async () => search("The Dell", "manchester"));
    expect(matches().map((row) => row.dataset.placeMenu).sort()).toEqual(["venue-osm-n11974926191", "venue-osm-w312918482"]);
    expect(matches().some((row) => row.textContent?.includes("East Meon"))).toBe(true);
    expect(matches().some((row) => row.textContent?.includes("Seaview"))).toBe(true);
    await act(async () => search("FortyFive Vinyl Cafe", "manchester"));
    expect(matches().map((row) => row.dataset.placeMenu)).toEqual(["venue-osm-n5073603342"]);
    await act(async () => search("McKays Hotel"));
    expect(matches().map((row) => row.dataset.placeMenu)).toEqual(["venue-osm-w238843241"]);
    await act(async () => search("McKays"));
    expect(matches()).toHaveLength(1);
    expect(matches()[0]?.textContent).toContain("Hotel");
    expect(matches()[0]?.textContent).toContain("138 Atholl Road");
    await act(async () => matches()[0]!.click());
    expect(leaveMap).toHaveBeenCalledWith("McKays", expect.any(Function));
    expect(onSelectVenue).not.toHaveBeenCalled();
  });

  it("keeps pending postcode, Eircode and named branch searches independent of the menu directory", async () => {
    const unavailable = vi.fn(() => { throw new Error("menu download failed"); });
    const request = vi.fn();
    const leaveMap = vi.fn(() => false);
    vi.doMock("@/lib/menuPlaces", unavailable);
    vi.stubGlobal("fetch", request);
    try {
      vi.useFakeTimers();
      container = document.body.appendChild(document.createElement("div"));
      root = createRoot(container);
      for (const [query, id, name, address] of [
        ["BT7 1JQ", "venue-uk-w480852126", "The Belfast Empire Music Hall", "Belfast BT7 1JQ"],
        ["D02N725", "venue-ie-w294962764", "The Temple Bar", "Dublin D02 N725"],
        ["Temple Bar Dublin", "venue-ie-w294962764", "The Temple Bar", "Temple Lane, Dublin"],
      ] as const) {
        leaveMap.mockClear();
        const reply = Promise.withResolvers<Response>();
        request.mockReturnValueOnce(reply.promise);
        await act(async () => root!.render(createElement(MapSearchSuggest, {
          id: "map-search", cityId: "london", query, onQueryChange: vi.fn(), venues: [], localities: [],
          userLocation: null, mapCenter: [-0.1, 51.5], placeholder: "Search", leaveMap,
          onSelectVenue: vi.fn(), onSelectUkBasePub: vi.fn(), onFlyToArea: vi.fn(),
        })));
        await act(async () => { await vi.dynamicImportSettled(); });
        const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
        act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
        expect(leaveMap).not.toHaveBeenCalled();
        await act(async () => { await vi.advanceTimersByTimeAsync(500); });
        await act(async () => reply.resolve(Response.json({
          nationalStatus: "ready", nationalPubs: [{ id, name, address, lat: 54, lng: -6 }],
        })));
        expect(container.querySelector("[data-venue-id]")?.getAttribute("data-venue-id")).toBe(id);
        expect(leaveMap).toHaveBeenCalledExactlyOnceWith("UK and Ireland", expect.any(Function));
        if (query === "Temple Bar Dublin") expect(unavailable).toHaveBeenCalled();
        else expect(unavailable).not.toHaveBeenCalled();
      }
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.doUnmock("@/lib/menuPlaces");
    }
  });

  it("keeps exact pub matches usable if the menu directory fails without choosing a partial match", async () => {
    const onSelectVenue = vi.fn();
    const unavailable = vi.fn(() => { throw new Error("menu download failed"); });
    vi.doMock("@/lib/menuPlaces", unavailable);
    vi.mocked(loadMapSearchIndex).mockResolvedValueOnce({
      ...SEARCH_INDEX,
      venues: [
        ...SEARCH_INDEX.venues,
        { id: "venue-mcr-the-dell", name: "The Dell", area: "Ancoats", cityId: "manchester" },
        { id: "venue-25y8c7", name: "The Counting House, EC3", area: "Cornhill", cityId: "london" },
        { id: "venue-mcr-anchor", name: "Anchor Bar", area: "Ancoats", cityId: "manchester",
          searchArea: "ancoats", searchNames: ["anchor bar", "anchor tap"] },
      ],
    });
    try {
      container = document.createElement("div");
      document.body.append(container);
      await act(async () => { root = createRoot(container); });
      const search = async (query: string) => {
        const partial = { ...londonVenue(), id: "venue-local-tavern", name: "The Dell Tavern" };
        await act(async () => root!.render(createElement(MapSearchSuggest, {
          id: "map-search", cityId: "london", query, onQueryChange: vi.fn(),
          venues: [londonVenue(), partial], localities: [], userLocation: null, mapCenter: [-0.1, 51.5],
          placeholder: "Search", onSelectVenue, onFlyToArea: vi.fn(),
        })));
        await act(async () => { await vi.dynamicImportSettled(); });
      };
      await search("hotel");
      expect(unavailable).not.toHaveBeenCalled();
      const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
      const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await search("Blackfri");
      expect(container.textContent).toContain("Couldn't load drinks menus");
      act(() => { enter(); });
      expect(onSelectVenue).not.toHaveBeenCalled();
      await search("The Blackfriar");
      act(() => { enter(); });
      expect(onSelectVenue).toHaveBeenCalledWith("venue-london-blackfriar");

      await search("The Dell");
      const visible = [...container.querySelectorAll<HTMLElement>('[role="option"][data-venue-id]')];
      expect(visible[0]?.dataset.venueId).toBe("venue-local-tavern");
      expect(visible.some((row) => row.dataset.venueId === "venue-mcr-the-dell")).toBe(true);
      act(() => { enter(); });
      expect(onSelectVenue).toHaveBeenLastCalledWith("venue-mcr-the-dell", "manchester");
      await search("The Counting House");
      expect(container.textContent).toContain("The Counting House, EC3");
      act(() => { enter(); });
      expect(onSelectVenue).toHaveBeenLastCalledWith("venue-25y8c7", "london");
      await search("Anchor Tap");
      expect(container.textContent).toContain("Anchor Bar");
      act(() => { enter(); });
      expect(onSelectVenue).toHaveBeenLastCalledWith("venue-mcr-anchor", "manchester");
    } finally {
      vi.doUnmock("@/lib/menuPlaces");
    }
  });

  it("puts a matching menu before a longer pub name while preserving an exact pub result", async () => {
    vi.mocked(loadMapSearchIndex).mockResolvedValueOnce({
      ...SEARCH_INDEX,
      venues: [...SEARCH_INDEX.venues, {
        id: "venue-dell", name: "Dell Bar", cityId: "manchester", area: "Ancoats",
        searchArea: "ancoats", searchNames: ["dell bar", "the dell"],
      }],
    });
    const onSelectVenue = vi.fn();
    const leaveMap = vi.fn(() => false);
    container = document.createElement("div");
    document.body.append(container);
    const show = (name: string, query = "WON", sourceName?: string) => root!.render(createElement(MapSearchSuggest, {
      id: "map-search", cityId: "london", query, onQueryChange: vi.fn(),
      venues: [{ ...londonVenue(), name, sourceName, id: "venue-won-test" }], localities: [],
      userLocation: null, mapCenter: [-0.1, 51.5], placeholder: "Search",
      onSelectVenue, onSelectUkBasePub: vi.fn(), onFlyToArea: vi.fn(), leaveMap,
    }));
    await act(async () => { root = createRoot(container); show("Wonder"); });
    await act(async () => { await vi.dynamicImportSettled(); });
    const options = () => [...container.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options().some((row) => row.textContent?.includes("Wonder"))).toBe(true);
    expect(options()[0]?.dataset.placeMenu).toBe("venue-osm-n4469410018");
    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(leaveMap).toHaveBeenCalledWith("WON", expect.any(Function));
    await act(async () => { show("WON"); });
    expect(options()[0]?.dataset.placeMenu).toBeUndefined();
    expect(options()[0]?.textContent).toContain("WON");
    expect(options().some((row) => row.dataset.placeMenu === "venue-osm-n4469410018")).toBe(true);

    await act(async () => { show("The Dell Tavern", "The Dell"); });
    expect(options()[0]?.dataset.venueId).toBe("venue-won-test");
    expect(options().some((row) => row.dataset.venueId === "venue-dell")).toBe(true);
    expect(options().some((row) => row.dataset.placeMenu && row.textContent?.includes("The Dell"))).toBe(true);
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(onSelectVenue).toHaveBeenCalledWith("venue-dell", "manchester");

    for (const name of ["Swan", "Swan Inn"]) {
      await act(async () => { show(name, "The Swan", name === "Swan Inn" ? "The Swan" : undefined); });
      expect(options().some((row) => row.dataset.placeMenu === "venue-osm-w594658776")).toBe(true);
      expect(options()[0]?.dataset.venueId).toBe("venue-won-test");
      onSelectVenue.mockClear();
      act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(onSelectVenue).toHaveBeenCalledWith("venue-won-test");
    }
  });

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

  it("opens a uniquely named town before a pub that only contains its name", async () => {
    const onSelectPlace = vi.fn();
    const onSelectVenue = vi.fn();
    container = document.body.appendChild(document.createElement("div"));
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "overlay", cityId: "london", query: "Dublin", onQueryChange: vi.fn(),
        venues: [{ ...londonVenue(), name: "The Dublin Castle" }], localities: [],
        places: [{ name: "Dublin", context: "Ireland", search: "dublin", kind: "place", lat: 53.34, lng: -6.26 }],
        userLocation: null, mapCenter: [-0.1, 51.5], placeholder: "Search", onSelectVenue, onSelectPlace, onFlyToArea: vi.fn(),
      }));
    });
    expect(container.querySelector('[role="option"]')?.textContent).toContain("Ireland");
    await vi.waitFor(() => expect(container.querySelector("input")!.getAttribute("aria-busy")).toBe("false"));
    act(() => container.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(onSelectPlace).toHaveBeenCalledWith(expect.objectContaining({ name: "Dublin" }));
    expect(onSelectVenue).not.toHaveBeenCalled();
  });

  it("shows the drink on Enter unless a pub here has that whole name", async () => {
    const pub = (id: string, name: string, cityId: "london" | "manchester") => ({ id, name, area: "", cityId, venueKind: "pub" as const });
    const bar = pub("venue-bri-bar", "The Guinness Bar", "manchester");
    const away = pub("venue-away", "The Corona", "manchester");
    const here = pub("venue-here", "The Corona", "london");
    const compare = vi.fn();
    const onSelectVenue = vi.fn();
    const enter = async (query: string, venues: typeof here[], loading = false, ready = true) => {
      act(() => root?.unmount());
      container?.remove();
      vi.mocked(loadMapSearchIndex).mockResolvedValueOnce({ cities: SEARCH_INDEX.cities, venues });
      container = document.body.appendChild(document.createElement("div"));
      const render = (waiting: boolean) => act(async () => {
        root!.render(createElement(MapSearchSuggest, {
          id: "map-search", mode: "overlay", cityId: "london", query, onQueryChange: vi.fn(), venues: [], localities: [],
          userLocation: null, mapCenter: [-0.1, 51.5], placeholder: "Search", onSelectVenue, onFlyToArea: vi.fn(),
          priceResults: "Cheapest", priceAnswer: { loading: waiting, ready: ready && !waiting, compare },
        }));
      });
      root = createRoot(container);
      await render(loading);
      await act(async () => { await vi.dynamicImportSettled(); });
      act(() => container.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      if (loading) {
        expect(compare).not.toHaveBeenCalled();
        await render(false);
      }
    };
    await enter("guinness", [bar]);
    expect(compare).toHaveBeenCalledTimes(1);
    await enter("corona", [away]);
    expect(compare).toHaveBeenCalledTimes(2);
    expect(onSelectVenue).not.toHaveBeenCalled();
    await enter("corona", [here]);
    expect(onSelectVenue).toHaveBeenCalledExactlyOnceWith("venue-here", "london");
    compare.mockClear();
    await enter("guinness", [bar], true);
    expect(compare).toHaveBeenCalledTimes(1);
    // No prices for the beer: the names are the only answer.
    await enter("guinness", [bar], false, false);
    expect(onSelectVenue).toHaveBeenLastCalledWith("venue-bri-bar", "manchester");
    expect(compare).toHaveBeenCalledTimes(1);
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
      groups.indexOf("Pubs in other cities"),
    );
    const crossCityIds = [...container.querySelectorAll<HTMLElement>(
      '[role="group"][aria-label="Pubs in other cities"] [data-venue-id]',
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
});

describe("a club name at the start of a town", () => {
  const axm = {
    id: "venue-uk-n5318342497", kind: "club", name: "AXM", address: "90, Glassford Street, Glasgow, G1 1UR",
    lat: 55.85952, lng: -4.24847, curatedVenueId: "",
  } as const;

  async function show(query: string, loaded: boolean) {
    const onSelectPlace = vi.fn();
    const onSelectUkBasePub = vi.fn();
    const leaveMap = vi.fn(() => true);
    container = document.body.appendChild(document.createElement("div"));
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "overlay", cityId: "london", query, onQueryChange: vi.fn(),
        venues: [], localities: [], includeLocalResults: false, ukBasePubs: loaded ? [axm] : [],
        places: [{ name: "Axminster", context: "EX", search: "axminster", kind: "town", lat: 50.78, lng: -3 }],
        userLocation: null, mapCenter: [-0.1, 51.5], placeholder: "Search", onSelectVenue: vi.fn(),
        onSelectPlace, onSelectUkBasePub, onFlyToArea: vi.fn(), leaveMap,
      }));
    });
    await act(async () => { await vi.dynamicImportSettled(); });
    const options = [...container.querySelectorAll<HTMLElement>('[role="option"]')];
    const press = (key: string) => act(() => container.querySelector("input")!.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true }),
    ));
    return { onSelectPlace, onSelectUkBasePub, leaveMap, options, press };
  }

  it.each([true, false])("puts one AXM option before Axminster and selects it on Enter (loaded %s)", async (loaded) => {
    const { options, press, onSelectPlace, onSelectUkBasePub, leaveMap } = await show(" axm ", loaded);
    expect(options.map((el) => el.dataset.venueId)).toEqual([axm.id, undefined]);
    expect(options[0]?.textContent).toContain("Club");
    expect(options[0]?.textContent).toContain("Glasgow");
    expect(options[1]?.textContent).toContain("Axminster");
    press("Enter");
    expect(onSelectPlace).not.toHaveBeenCalled();
    expect(loaded ? onSelectUkBasePub : leaveMap).toHaveBeenCalledTimes(1);
  });

  it.each(["Ax", "Axmi", "Axminster"])("keeps %s as a place query", async (q) => {
    const { options, press, onSelectPlace } = await show(q, false);
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain("Axminster");
    press("Enter");
    expect(onSelectPlace).toHaveBeenCalledWith(expect.objectContaining({ name: "Axminster" }));
  });

  it("lets the second suggestion take a visitor to the town", async () => {
    const { options, onSelectPlace, leaveMap } = await show("AXM", false);
    expect(options).toHaveLength(2);
    act(() => options[1]!.click());
    expect(onSelectPlace).toHaveBeenCalledWith(expect.objectContaining({ name: "Axminster" }));
    expect(leaveMap).not.toHaveBeenCalled();
  });
});
