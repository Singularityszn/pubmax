// UK national browse intent — the third map's entry, not a city pack.
// Below UK_BASE_MIN_ZOOM the map shows count bubbles, not pubs (payload
// contract); the banner must say pubs load on zoom, never that the country has none.

import { isNationalPubLinkId } from "@/lib/cityVenueIds";
import { WHOLE_MAP_NAME } from "@/lib/mapDisplayName";

const UK_NATIONAL_PARAM = "uk";
const UK_NATIONAL_PARAM_VALUE = "1";

/** Quiet overview: whole UK framed; pubs appear from zoom 12. */
export const UK_NATIONAL_MAP_VIEW = {
  // Rough geographic centre of Great Britain (lng, lat).
  center: [-2.5, 54.2] as [number, number],
  zoom: 5.6,
  pitch: 0,
  bearing: 0,
};

export const UK_NATIONAL_MAP_HREF = `/map?${UK_NATIONAL_PARAM}=${UK_NATIONAL_PARAM_VALUE}` as const;

/**
 * Where a reader searches for a UK town by name.
 *
 * The chooser's own route is retired: /choose-city 308s to /places. The
 * landing no longer mounts CityChooser; /places is the picker, and
 * `placesTownResults` reads `public/data/uk_base/places.json` when no city
 * row matches. The field is not focused on arrival; the path puts the
 * search on screen.
 */
export const UK_TOWN_SEARCH_HREF = "/places";

export function nationalBrowseCopy(placeName: string) {
  return {
    title: placeName === WHOLE_MAP_NAME ? `Pubs across the ${WHOLE_MAP_NAME}` : `Pubs in and around ${placeName}`,
    body: "Zoom in to load pubs on the map. Prices show where available.",
  };
}

export const NATIONAL_SEARCH_PLACEHOLDER = "Search pubs or towns";

export const UK_NATIONAL_ENTRY_LABEL = "Browse pubs across the UK and Ireland";

/** Below the pin zoom the map draws no count bubbles while pubs or bars are off. */
export function hiddenOverviewCopy(hidden: readonly string[]) {
  const pubs = hidden.includes("pub");
  if (pubs && hidden.includes("bar")) return { title: "Pubs and bars are hidden", body: null, action: "Show both" };
  return pubs
    ? { title: "Pubs are hidden", body: "Zoom in to see bars.", action: "Show pubs" }
    : { title: "Bars are hidden", body: "Zoom in to see pubs.", action: "Show bars" };
}

export function hasNationalWalk(params: URLSearchParams): boolean {
  return params.get("mode") === "build"
    && (params.get("pubs") ?? "").split(",").some((id) => isNationalPubLinkId(id.trim()));
}

export function hasNationalMapTarget(search: string): boolean {
  const params = new URLSearchParams(search);
  return isNationalPubLinkId(params.get("sel") ?? "") || hasNationalWalk(params);
}

export function isUkNationalBrowse(search: string | URLSearchParams): boolean {
  const params =
    typeof search === "string"
      ? new URLSearchParams(search.startsWith("?") ? search.slice(1) : search)
      : search;
  // A shared walk needs its own camera fit, even if the sender was browsing the national map.
  return params.get(UK_NATIONAL_PARAM) === UK_NATIONAL_PARAM_VALUE && !hasNationalWalk(params);
}
