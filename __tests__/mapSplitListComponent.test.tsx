// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MapSplitList from "@/components/map/MapSplitList";
import { MAP_SPLIT_LIST_DEBOUNCE_MS } from "@/lib/mapSplitList";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { Venue } from "@/lib/venues";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = ComponentProps<typeof MapSplitList>;

function venue(id: string, name: string, cheapestPrice: number | null, longitude = -0.13): Venue {
  return {
    id,
    name,
    latitude: 51.513,
    longitude,
    cheapestPrice,
    prices: [],
    primaryBorough: "Westminster",
    amenities: {},
    ...(cheapestPrice !== null ? { priceSource: "greeneking.co.uk", priceObservedAt: "2026-10-20" } : {}),
  } as unknown as Venue;
}

const CROWN = venue("venue-crown", "The Crown", 5.4);
const ANCHOR = venue("venue-anchor", "The Anchor", 4.2, -0.131);
const LAMB = venue("venue-lamb", "The Lamb", 6.1, -0.129);
const BASE_PUB = { id: "venue-uk-n1", name: "The Unlisted", lng: -0.132, lat: 51.513 } as UkBasePub;

const EMPTY_BASE: Props["ukBaseModel"] = { rows: [], total: 0, shown: 0, truncated: false };
const EMPTY_RESTAURANTS: Props["restaurantModel"] = { rows: [], total: 0, shown: 0, truncated: false };

let host: HTMLDivElement;
let root: Root;
let initialSortApplied: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-01T12:00:00.000Z"));
  // A 1440px desktop: the only width PubMap mounts the list at.
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: /min-width:\s*1024px/.test(query),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  initialSortApplied = false;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function props(overrides: Partial<Props> = {}): Props {
  return {
    cityName: "London",
    visibleVenues: [CROWN, ANCHOR],
    filteredVenues: [CROWN, ANCHOR, LAMB],
    ukBaseModel: EMPTY_BASE,
    restaurantModel: EMPTY_RESTAURANTS,
    venueSignals: new Map(),
    viewportCenter: [-0.13, 51.513],
    reader: null,
    loaded: true,
    viewLanding: false,
    map: null,
    onSelectVenue: () => {},
    onSelectUkBasePub: () => {},
    onPrefetchVenue: () => {},
    ...overrides,
  };
}

function render(overrides: Partial<Props> = {}, initialSort: "cheapest" | "nearest" = "cheapest") {
  act(() => root.render(createElement(MapSplitList, props(overrides))));
  if (!initialSortApplied) {
    initialSortApplied = true;
    if (initialSort === "cheapest") act(() => button("Cheapest").click());
  }
}

const rows = () => Array.from(host.querySelectorAll<HTMLButtonElement>("[data-split-row]"));
const rowNames = () => rows().map((row) => row.querySelector(".mapSplitListRowName")?.textContent);
const status = () => host.querySelector(".mapSplitListCount")?.textContent;

function button(name: string): HTMLButtonElement {
  const found = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (!found) throw new Error(`no ${name} button`);
  return found;
}

function pointer(target: Element, type: "pointerover" | "pointerout") {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget: document.body }));
  });
}

describe("the list beside the map, at desktop width", () => {
  it("keeps a selected drink lens price and its own caption on an anchor venue", () => {
    const bar = { ...venue("bar-lens", "Bar", 4), kind: "bar" as const,
      anchorLabel: "House cocktail", anchorObservedAt: "2026-07-26",
      anchorSourceUrl: "https://example.com/menu" };
    const pubs = [bar, venue("without-wine", "Pub without a wine price", 4)];
    render({ visibleVenues: pubs, filteredVenues: pubs, lensNoun: "Wine", lensPrices: new Map([
      [bar.id, { venueId: bar.id, category: "wine", categoryLabel: "House wine", priceGbp: 6.4,
        observedAt: "2026-10-28", source: "community" }],
    ]) });
    const row = rows().find((item) => item.textContent?.includes("House wine"))!;
    const other = rows().find((item) => item.textContent?.includes("Pub without a wine price"))!;
    expect(other.querySelector('.mapSplitListRowMain [aria-hidden="true"]')?.textContent?.trim()).toBe("📍");
    expect(row.textContent).toContain("£6.40");
    expect(row.textContent).toContain("House wine");
    expect(row.querySelector('.mapSplitListRowMain [aria-hidden="true"]')?.textContent?.trim()).toBe("🍷");
    expect(row.textContent).not.toContain("House cocktail");
    expect(row.textContent).not.toContain("example.com");
  });

  it("holds its rows while the pointer is over the list, so a click opens the row it pressed", () => {
    const onSelectVenue = vi.fn();
    render({ onSelectVenue });
    const list = host.querySelector(".mapSplitList")!;
    pointer(list, "pointerover");

    // Pubs keep arriving as the map streams in more of the view.
    const boot = venue("venue-boot", "The Boot", 3.9);
    render({ onSelectVenue, visibleVenues: [CROWN, ANCHOR, boot], filteredVenues: [CROWN, ANCHOR, boot] });
    act(() => vi.advanceTimersByTime(MAP_SPLIT_LIST_DEBOUNCE_MS));
    expect(rowNames()).toEqual(["The Anchor", "The Crown"]);
    act(() => rows()[1]!.click());
    expect(onSelectVenue).toHaveBeenLastCalledWith("venue-crown");

    pointer(list, "pointerout");
    act(() => vi.advanceTimersByTime(MAP_SPLIT_LIST_DEBOUNCE_MS));
    expect(rowNames()).toEqual(["The Boot", "The Anchor", "The Crown"]);
  });

  it("releases a pint hold on drink change and cannot recapture old rows during debounce", () => {
    const pintVenues = [CROWN], whiskyVenues = [ANCHOR];
    const basePub = { ...BASE_PUB, mapEstimateLabel: "£4.50" };
    const initial = { visibleVenues: pintVenues, filteredVenues: pintVenues, filterState: {}, ukBaseModel: { rows: [{ id: basePub.id, name: basePub.name, priceLabel: "£4.50", rankGbp: null, pub: basePub }], total: 1, shown: 1, truncated: false } };
    render(initial, "nearest");
    pointer(host.querySelector(".mapSplitList")!, "pointerover");
    expect(host.textContent).toContain("£4.50");
    const whisky = { visibleVenues: whiskyVenues, filteredVenues: whiskyVenues, filterState: {}, ukBaseModel: EMPTY_BASE,
      lensNoun: "Whisky", lensPrices: new Map([[ANCHOR.id, { venueId: ANCHOR.id, category: "whisky" as const, categoryLabel: "Whisky", priceGbp: 7, observedAt: "2026-10-28", source: "community" as const }]]) };
    render({ ...whisky, visibleVenues: pintVenues, filteredVenues: pintVenues, ukBaseModel: initial.ukBaseModel });
    pointer(host.querySelector(".mapSplitList")!, "pointerover");
    expect(host.textContent).not.toContain("£4.50");
    expect(host.textContent).not.toContain("£5.40");
    render(whisky);
    act(() => vi.advanceTimersByTime(MAP_SPLIT_LIST_DEBOUNCE_MS));
    expect(rowNames()).toEqual(["The Anchor"]);
    expect(host.textContent).not.toContain("£5.40");
  });

  it("selects listed venues and restaurants by id, and unlisted pubs by their base record", () => {
    const onSelectVenue = vi.fn();
    const onSelectUkBasePub = vi.fn();
    render({
      onSelectVenue,
      onSelectUkBasePub,
      ukBaseModel: {
        rows: [{ id: BASE_PUB.id, name: BASE_PUB.name, priceLabel: "Other pub", pub: BASE_PUB }],
        total: 1,
        shown: 1,
        truncated: false,
      },
      restaurantModel: {
        rows: [{ id: "restaurant-kitchen", name: "The Kitchen", priceLabel: "Restaurant · no price", lng: -0.13, lat: 51.513 }],
        total: 1,
        shown: 1,
        truncated: false,
      },
    });
    act(() => rows()[1]!.click());
    expect(onSelectVenue).toHaveBeenCalledWith("venue-crown");
    const base = rows().find((row) => row.dataset.venueId === BASE_PUB.id)!;
    expect(base.querySelector(".mapSplitListRowTrust")?.textContent).toBe("Other pub");
    act(() => base.click());
    expect(onSelectUkBasePub).toHaveBeenCalledWith(BASE_PUB);
    expect(onSelectVenue).toHaveBeenCalledTimes(1);
    const restaurant = rows().find((row) => row.dataset.venueId === "restaurant-kitchen")!;
    expect(restaurant.textContent).toContain("Restaurant · no price");
    act(() => restaurant.click());
    expect(onSelectVenue).toHaveBeenLastCalledWith("restaurant-kitchen");
    expect(onSelectUkBasePub).toHaveBeenCalledTimes(1);
  });

  it("says the pubs did not load, never that nothing is in view, when the venue read failed", () => {
    const onRetryVenueData = vi.fn();
    render({ visibleVenues: [], loaded: true, venueDataFailed: true, onRetryVenueData });
    act(() => vi.advanceTimersByTime(MAP_SPLIT_LIST_DEBOUNCE_MS));
    expect(status()).toBe("Pubs didn’t load");
    expect(host.querySelector(".mapSplitListEmpty")?.textContent).not.toMatch(/Nothing in view/);
    act(() => button("Retry").click());
    expect(onRetryVenueData).toHaveBeenCalledTimes(1);

    // The retry's read is in flight: the list waits rather than repeating either claim.
    render({ visibleVenues: [], loaded: false, venueDataFailed: false, onRetryVenueData });
    expect(status()).toBe("Loading…");
    render({ visibleVenues: [CROWN], loaded: true, venueDataFailed: false, onRetryVenueData });
    act(() => vi.advanceTimersByTime(MAP_SPLIT_LIST_DEBOUNCE_MS));
    expect(status()).toBe("1 place in view, cheapest first");
  });
});
