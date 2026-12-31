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
});

it("keeps UK pubs beside a café and lets Enter follow the exact local menu first", async () => {
  loadMapSearchIndex.mockResolvedValue(COMPLETE_INDEX);
  const leaveMap = vi.fn(() => false);
  const request = vi.fn(async () => Response.json({
    nationalStatus: "ready",
    nationalPubs: [{ id: "venue-uk-n429269516", name: "Feather and Heart Inn", address: "Market Place", lat: 53.91, lng: -0.17 }],
  }));
  vi.stubGlobal("fetch", request);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const show = async (query: string) => {
    await act(async () => root?.render(createElement(MapSearchSuggest, {
      id: "map-search", cityId: "london", query, onQueryChange: vi.fn(),
      venues: [], localities: [], userLocation: null, mapCenter: [-0.1276, 51.5072],
      placeholder: "Search", onSelectVenue: vi.fn(), onFlyToArea: vi.fn(), onSelectUkBasePub: vi.fn(), leaveMap,
    })));
    await settle();
    await act(async () => vi.advanceTimersByTimeAsync(500).then(() => undefined));
  };
  try {
    vi.useFakeTimers();
    await show("Feath");
    expect(container.textContent).toContain("Feather & Heart");
    expect(container.textContent).toContain("Feather and Heart Inn");
    await show("Feather and Heart");
    expect(container.textContent).toContain("Feather & Heart");
    expect(container.textContent).toContain("Feather and Heart Inn");
    expect(request).toHaveBeenCalledTimes(2);
    const options = [...container.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((el) => el.dataset.placeMenu ?? el.dataset.venueId)).toEqual([
      "venue-osm-n10687837316", "venue-uk-n429269516",
    ]);
    const input = container.querySelector<HTMLInputElement>('[role="combobox"]')!;
    const press = (key: string) => act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    press("Enter");
    expect(leaveMap).toHaveBeenLastCalledWith("Feather & Heart", expect.any(Function));
    press("ArrowDown");
    press("ArrowDown");
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1]!.id);
    press("Enter");
    expect(leaveMap).toHaveBeenLastCalledWith("UK and Ireland", expect.any(Function));
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("opens a pub before a menu of the same name and never guesses a menu when pubs could not be checked", async () => {
  loadMapSearchIndex.mockResolvedValue(COMPLETE_INDEX);
  const leaveMap = vi.fn(() => false);
  const pending = Promise.withResolvers<Response>();
  const request = vi.fn().mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch", request);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const show = async (query: string) => {
    await act(async () => root?.render(createElement(MapSearchSuggest, {
      id: "map-search", cityId: "london", query, onQueryChange: vi.fn(),
      venues: [], localities: [], userLocation: null, mapCenter: [-0.1276, 51.5072],
      placeholder: "Search", onSelectVenue: vi.fn(), onFlyToArea: vi.fn(), onSelectUkBasePub: vi.fn(), leaveMap,
    })));
    await settle();
  };
  const enter = () => act(() => {
    container.querySelector('[role="combobox"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  const wait = () => act(async () => vi.advanceTimersByTimeAsync(500).then(() => undefined));
  try {
    vi.useFakeTimers();
    await show("Cross Foxes");
    expect(container.querySelector("[data-place-menu]")).not.toBeNull();
    enter();
    expect(leaveMap).not.toHaveBeenCalled();
    await wait();
    await act(async () => pending.resolve(Response.json({
      nationalStatus: "ready",
      nationalPubs: [{ id: "venue-uk-n429269516", name: "Cross Foxes", address: "Gobowen", lat: 52.89, lng: -3.03 }],
    })));
    expect(leaveMap).toHaveBeenCalledExactlyOnceWith("UK and Ireland", expect.any(Function));
    expect(container.querySelector('[role="option"]')?.getAttribute("data-venue-id")).toBe("venue-uk-n429269516");

    leaveMap.mockClear();
    await show("The Bluebird");
    await wait();
    expect(container.querySelector("[data-place-menu]")).not.toBeNull();
    expect(container.textContent).toContain(NOT_CHECKED);
    expect(retryButton()).toBeDefined();
    enter();
    expect(leaveMap).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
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
    await show("SE1");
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
    request.mockResolvedValueOnce(reply("venue-ie-w294962764", "The Temple Bar"));
    await show("Temple Bar Dublin");
    expect(container.querySelector('[data-venue-id="venue-ie-w294962764"]')).not.toBeNull();
    request.mockResolvedValueOnce(reply("venue-uk-w480852126", "The Belfast Empire Music Hall"));
    await show("BT7 1JQ");
    expect(container.querySelector('[data-venue-id="venue-uk-w480852126"]')).not.toBeNull();
    expect(container.querySelector(".mapSearchSuggestEmptyHint")).toBeNull();
    request.mockResolvedValueOnce(reply("venue-ie-w294962764", "The Temple Bar"));
    await show("D02 N725");
    expect(container.querySelector('[data-venue-id="venue-ie-w294962764"]')).not.toBeNull();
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
