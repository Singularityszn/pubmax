// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MapSearchIndex } from "@/lib/mapSearchIndex";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const CITIES = [{ id: "london", name: "London" }] as const;
// London's pack did not load, so only the venues the map held made the index.
const PARTIAL_INDEX = { cities: CITIES, venues: [] } satisfies MapSearchIndex;
const COMPLETE_INDEX = {
  cities: CITIES,
  venues: [
    {
      id: "venue-eltcmh",
      name: "The Blackfriar",
      area: "City of London",
      cityId: "london",
    },
  ],
} satisfies MapSearchIndex;

const loadMapSearchIndex = vi.fn<() => Promise<MapSearchIndex>>();

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/mapSearchIndexLoader", () => ({
  isCompleteMapSearchIndex: (index: MapSearchIndex) => index === COMPLETE_INDEX,
  loadMapSearchIndex: () => loadMapSearchIndex(),
}));

import MapSearchSuggest from "@/components/map/MapSearchSuggest";

const NO_MATCH = "Nothing matching that";
const NOT_CHECKED = "We couldn't check every pub.";
const retryButton = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry");

let container: HTMLDivElement;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  loadMapSearchIndex.mockReset();
});

async function settle() {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}

describe("Map search index retry", () => {
  it("keeps an unpriced duplicate out of reach while its London venue is loading", async () => {
    const pending = Promise.withResolvers<MapSearchIndex>();
    loadMapSearchIndex.mockReturnValueOnce(pending.promise);
    const onSelectVenue = vi.fn();
    const onSelectUkBasePub = vi.fn();
    const pub = {
      id: "venue-uk-n1", name: "The Blackfriar", address: "174 Queen Victoria Street",
      kind: "pub" as const, lat: 51.5116, lng: -0.1042, curatedVenueId: "venue-eltcmh",
    };
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "overlay", cityId: "london", query: "Blackfriar",
        onQueryChange: vi.fn(), venues: [], localities: [], userLocation: null,
        mapCenter: [-0.1276, 51.5072], placeholder: "Search the map", onSelectVenue,
        onFlyToArea: vi.fn(), onSelectUkBasePub,
        ukBasePubs: [pub, { ...pub, id: "venue-uk-n2", address: "Another street", curatedVenueId: "" }],
      }));
    });
    expect(container.querySelector('[data-venue-id="venue-uk-n1"]')).toBeNull();
    expect(container.querySelector('[data-venue-id="venue-uk-n2"]')).not.toBeNull();
    await act(async () => pending.resolve(COMPLETE_INDEX));
    await settle();
    const option = container.querySelector<HTMLElement>('[data-venue-id="venue-eltcmh"]')!;
    act(() => option.click());
    expect(onSelectVenue).toHaveBeenCalledWith("venue-eltcmh", "london");
    expect(onSelectUkBasePub).not.toHaveBeenCalled();
  });

  it.each(["SE1 9AA", "N1", "SE1"])("recovers an unsupported postcode as an area search, never a pub submission: %s", async (query) => {
    loadMapSearchIndex.mockResolvedValue(COMPLETE_INDEX);
    const onQueryChange = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "postcode-search", mode: "overlay", cityId: "london", query, onQueryChange,
        ukBasePubs: [{ id: "venue-uk-n1", name: "Yield N1", kind: "pub", address: "N1 2NA", lat: 51.5, lng: -0.1, curatedVenueId: "" }],
        venues: [], localities: [], userLocation: null, mapCenter: [-0.1276, 51.5072],
        placeholder: "Search the map", onSelectVenue: vi.fn(), onFlyToArea: vi.fn(),
      }));
    });
    await settle();
    expect(container.querySelector('[data-testid="map-search-add-pub"]')).toBeNull();
    const recovery = container.querySelector<HTMLButtonElement>(".mapSearchSuggestEmpty button");
    expect(recovery).not.toBeNull();
    act(() => recovery!.click());
    expect(onQueryChange).toHaveBeenCalledWith("");
  });
  it("holds Enter for a pub outside the loaded map while the index arrives", async () => {
    const pending = Promise.withResolvers<MapSearchIndex>();
    loadMapSearchIndex.mockReturnValueOnce(pending.promise);
    const onSelectVenue = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "overlay", cityId: "london", query: "Blackfriar",
        onQueryChange: vi.fn(), venues: [], localities: [], userLocation: null,
        mapCenter: [-0.1276, 51.5072], placeholder: "Search the map", onSelectVenue, onFlyToArea: vi.fn(),
      }));
    });
    act(() => { container.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(onSelectVenue).not.toHaveBeenCalled();
    await act(async () => pending.resolve(COMPLETE_INDEX));
    await settle();
    expect(onSelectVenue.mock.calls).toEqual([["venue-eltcmh", "london"]]);
  });

  it.each([
    ["is missing a city pack", () => Promise.resolve(PARTIAL_INDEX)],
    ["did not load", () => Promise.reject(new Error("offline"))],
  ])("does not call it a miss when the index %s, and reads it again on Retry", async (_case, unread) => {
    loadMapSearchIndex.mockImplementationOnce(unread).mockResolvedValueOnce(COMPLETE_INDEX);
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "overlay", cityId: "london", query: "Dark Horse", onQueryChange: vi.fn(),
        venues: [], localities: [], userLocation: null, mapCenter: [-0.1276, 51.5072],
        placeholder: "Search the map", onSelectVenue: vi.fn(), onFlyToArea: vi.fn(),
      }));
    });
    await settle();
    expect(container.textContent).toContain(NOT_CHECKED);
    expect(container.textContent).not.toContain(NO_MATCH);

    act(() => retryButton()!.click());
    await settle();
    expect(loadMapSearchIndex).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain(NO_MATCH);
    expect(container.textContent).not.toContain(NOT_CHECKED);
  });

  it("reads again on the desktop toolbar when a click on Retry gives the button no focus", async () => {
    loadMapSearchIndex.mockResolvedValueOnce(PARTIAL_INDEX).mockResolvedValueOnce(COMPLETE_INDEX);
    container = document.createElement("div");
    document.body.append(container);
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(MapSearchSuggest, {
        id: "map-search", mode: "toolbar", cityId: "london", query: "Dark Horse", onQueryChange: vi.fn(),
        venues: [], localities: [], userLocation: null, mapCenter: [-0.1276, 51.5072],
        placeholder: "Search the map", onSelectVenue: vi.fn(), onFlyToArea: vi.fn(),
      }));
    });
    const input = container.querySelector("input")!;
    act(() => { input.focus(); input.click(); });
    await settle();
    expect(container.textContent).toContain(NOT_CHECKED);
    act(() => {
      const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      retryButton()!.dispatchEvent(press);
      // Safari moves no focus to a clicked button, so an unstopped press only blurs the field.
      if (!press.defaultPrevented) input.blur();
    });
    act(() => retryButton()?.click());
    await settle();
    expect(loadMapSearchIndex).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain(NO_MATCH);
  });

  it("asks again on the next focus after an index missing a city pack", async () => {
    loadMapSearchIndex
      .mockResolvedValueOnce(PARTIAL_INDEX)
      .mockResolvedValueOnce(COMPLETE_INDEX);
    container = document.createElement("div");
    document.body.append(container);

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(MapSearchSuggest, {
          id: "map-search",
          mode: "overlay",
          cityId: "london",
          query: "Blackfriar",
          onQueryChange: vi.fn(),
          venues: [],
          localities: [],
          userLocation: null,
          mapCenter: [-0.1276, 51.5072],
          placeholder: "Search the map",
          onSelectVenue: vi.fn(),
          onFlyToArea: vi.fn(),
        }),
      );
    });
    await settle();
    expect(loadMapSearchIndex).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-venue-id="venue-eltcmh"]')).toBeNull();

    const input = container.querySelector<HTMLInputElement>('[role="combobox"]');
    act(() => input!.blur());
    act(() => input!.focus());
    await settle();

    expect(loadMapSearchIndex).toHaveBeenCalledTimes(2);
    expect(
      container.querySelector('[role="group"][aria-label="Venues"] [data-venue-id="venue-eltcmh"]'),
    ).not.toBeNull();

    act(() => input!.blur());
    act(() => input!.focus());
    await settle();
    expect(loadMapSearchIndex).toHaveBeenCalledTimes(2);
  });
});

it.each(["quiet pub with a fire near soho", "A missing pub"])('offers Pal for a search miss: %s', async (query) => {
  loadMapSearchIndex.mockResolvedValue(COMPLETE_INDEX);
  container = document.createElement("div");
  document.body.append(container);
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(MapSearchSuggest, {
      id: "map-search", mode: "overlay", cityId: "london", query, onQueryChange: vi.fn(),
      venues: [], localities: [], userLocation: null, mapCenter: [-0.1276, 51.5072],
      placeholder: "Search the map", onSelectVenue: vi.fn(), onFlyToArea: vi.fn(),
    }));
  });
  await settle();
  const link = [...container.querySelectorAll("a")].find((item) => item.textContent?.includes("Ask Pub Pal"));
  expect(link).toBeDefined();
  const target = new URL(link!.href);
  expect(target.pathname).toBe("/pal/chat");
  expect(target.searchParams.get("draft")).toBe(query);
});

it.each(["overlay", "toolbar"] as const)("offers Pal after matching venues in %s search", async (mode) => {
  const query = "The Blackfriar Tavern London";
  loadMapSearchIndex.mockResolvedValue({
    cities: CITIES,
    venues: [{ id: "venue-match", name: query, area: "London", cityId: "london" }],
  });
  container = document.createElement("div");
  document.body.append(container);
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(MapSearchSuggest, {
      id: "map-search", mode, cityId: "london", query, onQueryChange: vi.fn(),
      venues: [], localities: [], userLocation: null, mapCenter: [-0.1276, 51.5072],
      placeholder: "Search the map", onSelectVenue: vi.fn(), onFlyToArea: vi.fn(),
    }));
  });
  act(() => {
    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
    input.focus();
    input.click();
  });
  await settle();
  const venue = container.querySelector('[data-venue-id="venue-match"]');
  expect(venue).not.toBeNull();
  const link = [...container.querySelectorAll("a")].find((item) => item.textContent?.includes("Ask Pub Pal"));
  expect(link).toBeDefined();
  expect(new URL(link!.href).searchParams.get("draft")).toBe(query);
  expect(venue!.compareDocumentPosition(link!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  const suggestions = container.querySelector('[role="listbox"]')!;
  expect(suggestions.contains(link!)).toBe(false);
  expect(suggestions.parentElement!.lastElementChild).toBe(link);
});

it("recovers an off-screen UK pub only when the map has no match and discards a stale reply", async () => {
  loadMapSearchIndex.mockResolvedValue(COMPLETE_INDEX);
  const first = Promise.withResolvers<Response>();
  const request = vi.fn().mockReturnValueOnce(first.promise);
  vi.stubGlobal("fetch", request);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const show = async (query: string) => {
    await act(async () => root?.render(createElement(MapSearchSuggest, {
      id: "map-search", mode: "overlay", cityId: "london", query, onQueryChange: vi.fn(),
      venues: [], localities: [], userLocation: null, mapCenter: [-0.1276, 51.5072],
      placeholder: "Search the map", onSelectVenue: vi.fn(), onFlyToArea: vi.fn(), onSelectUkBasePub: vi.fn(),
    })));
    await settle();
    await act(async () => vi.advanceTimersByTimeAsync(500).then(() => undefined));
  };
  const reply = (id: string, name: string) => Response.json({
    nationalStatus: "ready", nationalPubs: [{ id, name, address: "Market Place", lat: 53.91, lng: -0.17 }],
  });
  try {
    vi.useFakeTimers();
    await show("Blackfriar");
    await show("SE1 9AA");
    expect(request).not.toHaveBeenCalled();
    await show("Dark Horse Croydon");
    expect(request).toHaveBeenCalledOnce();
    request.mockResolvedValueOnce(reply("venue-uk-n429269516", "New Inn"));
    await show("New Inn Hornsea");
    expect(request.mock.calls[0]?.[1].signal.aborted).toBe(true);
    await act(async () => first.resolve(reply("venue-uk-n603263788", "Dark Horse")));
    const rows = container.querySelectorAll('[role="option"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.getAttribute("data-venue-id")).toBe("venue-uk-n429269516");
    expect(rows[0]?.textContent).toContain("Market Place");
    expect(container.querySelector('[data-testid="map-search-no-results"]')).toBeNull();
    request.mockResolvedValueOnce(Response.json({ nationalStatus: "ready", nationalPubs: [] }));
    await show("Another pub");
    expect(container.querySelector('[data-venue-id="venue-uk-n429269516"]')).toBeNull();
    expect(container.textContent).toContain(NO_MATCH);
    expect(retryButton()).toBeUndefined();

    // Offline, refused, and a 200 that says the national list did not load.
    for (const [index, failed] of [
      () => Promise.reject(new Error("offline")),
      () => Promise.resolve(Response.json({ error: "Too many searches" }, { status: 429 })),
      () => Promise.resolve(Response.json({ nationalStatus: "degraded", nationalPubs: [] })),
    ].entries()) {
      request.mockImplementationOnce(failed);
      await show(`Unread pub ${index}`);
      expect(container.textContent).toContain(NOT_CHECKED);
      expect(container.textContent).not.toContain(NO_MATCH);
    }
    request.mockResolvedValueOnce(reply("venue-uk-n1", "Unread pub 2"));
    act(() => retryButton()!.click());
    await act(async () => vi.advanceTimersByTimeAsync(500).then(() => undefined));
    expect(container.querySelector('[data-venue-id="venue-uk-n1"]')).not.toBeNull();
    expect(container.textContent).not.toContain(NOT_CHECKED);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
