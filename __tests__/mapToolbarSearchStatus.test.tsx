import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import MapToolbar from "@/components/map/MapToolbar";
import { SPOONS_VALUE_LENS_OFF } from "@/lib/spoonsValue";
import type { UkBasePub, UkBaseStreamStatus } from "@/lib/ukBasePubs";
import { defaultVenueKindVisibility } from "@/lib/venueKindFilters";
import { initialFilters, type Filters } from "@/lib/venues";
import { computeZonePintIndex } from "@/lib/zones";

type SearchProps = NonNullable<ComponentProps<typeof MapToolbar>["searchProps"]>;

const noop = () => undefined;
const POLISH_BAR: UkBasePub = {
  id: "venue-uk-n1", name: "Polish Bar", address: "", lat: 51.52, lng: -0.12, curatedVenueId: "", kind: "bar",
};

function toolbar(query: string, ukBasePubs: UkBasePub[], searchPicked = false, ukBaseStatus: UkBaseStreamStatus = "ready", filters: Partial<Filters> = {}): string {
  return renderToStaticMarkup(
    <MapToolbar
      query={query} onQueryChange={noop} searchContent={<input aria-label="Search pubs" />}
      searchProps={{ ukBasePubs } as Partial<SearchProps> as SearchProps}
      favoritePint={null} onFavoritePintChange={noop} drinkFiltersActive={false} drinkCategory="" drinkBrand=""
      onDrinkBrandChange={noop} onDrinkLaneChange={noop} drinkLaneStatus="ready"
      spoonsValueOn={false} spoonsValueLens={SPOONS_VALUE_LENS_OFF} onSpoonsValueChange={noop}
      personaId={null} onPersonaSelect={noop} personaTonightCategory={null}
      planningOpen={false} detailOpen={false} desktopLaneActive drawerBesideMap onTogglePlanning={noop}
      filters={{ ...initialFilters, ...filters, query }} onFiltersChange={noop}
      searchSettled filteredVenueCount={0} searchPicked={searchPicked} ukBaseStatus={ukBaseStatus} savedOnly={false} searchableVenueCount={10}
      zoneIndex={computeZonePintIndex([])} experienceLens="all" experienceSummary="" onExperienceLensChange={noop}
      venueKindVisibility={defaultVenueKindVisibility()} onVenueKindVisibilityChange={noop}
    />,
  );
}
const noneMatch = (...input: Parameters<typeof toolbar>) => toolbar(...input).includes("No venues on this map match");

it("denies a match only when no place on the map has the name and the reader picked none", () => {
  expect(noneMatch("Nowhere Arms", [POLISH_BAR])).toBe(true);
  expect(noneMatch("Polish Bar", [])).toBe(true);
  expect(noneMatch("Polish Bar", [POLISH_BAR])).toBe(false);
  expect(noneMatch("Polish Bar", [], true)).toBe(false);
});

it("denies nothing while the UK pubs are not read", () => {
  for (const status of ["loading", "unavailable", "zoom_required"] as const) {
    expect(noneMatch("Polish Bar", [], false, status), status).toBe(false);
  }
});

it("blames the filters only when one is on", () => {
  expect(toolbar("Nowhere Arms", [])).not.toContain("with your current filters");
  expect(toolbar("Nowhere Arms", [], false, "ready", { stopCount: 3 })).not.toContain("with your current filters");
  expect(toolbar("Nowhere Arms", [], false, "ready", { requireBeerGarden: true })).toContain("with your current filters");
});
