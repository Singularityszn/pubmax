// @vitest-environment jsdom

import { act, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import type { MapSearchIndex } from "@/lib/mapSearchIndex";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const loadMapSearchIndex = vi.hoisted(() => vi.fn<() => Promise<MapSearchIndex>>());
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/mapSearchIndexLoader", () => ({ isCompleteMapSearchIndex: () => true, loadMapSearchIndex }));

import MapToolbar from "@/components/map/MapToolbar";
import { SPOONS_VALUE_LENS_OFF } from "@/lib/spoonsValue";
import { defaultVenueKindVisibility } from "@/lib/venueKindFilters";
import { initialFilters, type Venue } from "@/lib/venues";
import { computeZonePintIndex } from "@/lib/zones";

type SearchProps = NonNullable<ComponentProps<typeof MapToolbar>["searchProps"]>;
const noop = () => undefined;
const nationalPubs = vi.fn(() => Response.json({ nationalPubs: [] }));
const denies = () => document.body.textContent!.includes("No venues match");

beforeEach(() => {
  loadMapSearchIndex.mockResolvedValue({
    cities: [{ id: "london", name: "London" }, { id: "manchester", name: "Manchester" }],
    venues: [{ id: "venue-1", name: "The Chestergate", area: "Stockport", cityId: "manchester" }],
  });
  vi.stubGlobal("fetch", async () => nationalPubs());
});
afterEach(() => { vi.unstubAllGlobals(); nationalPubs.mockReset().mockImplementation(() => Response.json({ nationalPubs: [] })); });

function Toolbar({ start, venues = [], searchPicked = false }: { start: string; venues?: Venue[]; searchPicked?: boolean }) {
  const [query, setQuery] = useState(start);
  const searchProps = {
    id: "map-search", mode: "toolbar", cityId: "london", query, onQueryChange: setQuery, venues, localities: [], userLocation: null,
    mapCenter: [-0.1276, 51.5072], placeholder: "Search", onSelectVenue: noop, onSelectUkBasePub: noop, onFlyToArea: noop,
  } satisfies SearchProps;
  return <MapToolbar
    query={query} onQueryChange={setQuery} searchProps={searchProps}
    favoritePint={null} onFavoritePintChange={noop} drinkFiltersActive={false} drinkCategory="" drinkBrand=""
    onDrinkBrandChange={noop} onDrinkLaneChange={noop} drinkLaneStatus="ready"
    spoonsValueOn={false} spoonsValueLens={SPOONS_VALUE_LENS_OFF} onSpoonsValueChange={noop}
    personaId={null} onPersonaSelect={noop} personaTonightCategory={null}
    planningOpen={false} detailOpen={false} desktopLaneActive drawerBesideMap onTogglePlanning={noop}
    filters={{ ...initialFilters, query }} onFiltersChange={noop}
    searchSettled filteredVenueCount={0} searchPicked={searchPicked} searchableVenueCount={10}
    zoneIndex={computeZonePintIndex([])} experienceLens="all" experienceSummary="" onExperienceLensChange={noop}
    venueKindVisibility={defaultVenueKindVisibility()} onVenueKindVisibilityChange={noop}
  />;
}

async function open(props: ComponentProps<typeof Toolbar>): Promise<HTMLInputElement> {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  onTestFinished(() => { act(() => root.unmount()); document.body.replaceChildren(); });
  await act(async () => { root.render(<Toolbar {...props} />); await vi.dynamicImportSettled(); });
  return vi.waitFor(() => {
    const field = document.querySelector<HTMLInputElement>("#map-search");
    if (!field) throw new Error("The search box has not mounted");
    return field;
  });
}
const listAnswers = () => vi.waitFor(async () => {
  await act(async () => {});
  expect(document.querySelector("#map-search")!.getAttribute("aria-busy")).not.toBe("true");
  expect(document.querySelector(".mapSearchSuggestPanel")).not.toBeNull();
});
const search = async (props: ComponentProps<typeof Toolbar>) => {
  const field = await open(props);
  await act(async () => { field.focus(); field.click(); });
  await listAnswers();
  await act(async () => document.querySelector<HTMLButtonElement>("[aria-label='Close search results']")!.click());
  expect(document.querySelector(".mapSearchSuggestPanel")).toBeNull();
};

it("says nothing about a link's words until the list has answered", async () => {
  await open({ start: "Nowhere Arms" });
  expect(denies()).toBe(false);
  expect(loadMapSearchIndex).not.toHaveBeenCalled();
});

it("denies a match only when the list has no row", async () => {
  await search({ start: "Nowhere Arms" });
  expect(denies()).toBe(true);
});

it.each(["Manchester", "The Chestergate"])("does not deny %s, which the list finds in another city", async (start) => {
  await search({ start });
  expect(denies()).toBe(false);
});

it("does not deny a UK pub that only the national search finds", async () => {
  nationalPubs.mockImplementation(() => Response.json({ nationalPubs: [{ id: "venue-uk-n1", name: "Polish Bar", address: "", lat: 53, lng: -2 }] }));
  await search({ start: "Polish Bar" });
  expect(denies()).toBe(false);
});

it("does not deny a match when the national search failed", async () => {
  nationalPubs.mockImplementation(() => new Response(null, { status: 503 }));
  await search({ start: "Nowhere Arms" });
  expect(denies()).toBe(false);
});

it("still says that the filters hide a pub of this map, until the reader opens it", async () => {
  const venues = [{ id: "venue-2", name: "The Quizzical Heron", kind: "pub", lat: 51.51, lng: -0.1, area: "", borough: "", address: "" } as unknown as Venue];
  await search({ start: "Quizzical Heron", venues });
  expect(denies()).toBe(true);
  document.body.replaceChildren();
  await search({ start: "Quizzical Heron", venues, searchPicked: true });
  expect(denies()).toBe(false);
});
