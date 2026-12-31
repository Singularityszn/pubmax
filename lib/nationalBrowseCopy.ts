import { WHOLE_MAP_NAME } from "@/lib/mapDisplayName";

/**
 * Below UK_BASE_MIN_ZOOM the map shows count bubbles, not pubs (payload
 * contract). The banner says pubs load on zoom, never that a place has none.
 */
export function nationalBrowseCopy(placeName: string) {
  return {
    title: placeName === WHOLE_MAP_NAME ? `Pubs across the ${WHOLE_MAP_NAME}` : `Pubs in and around ${placeName}`,
    body: "Zoom in to load pubs on the map. Prices show where available.",
  };
}

/** Below the pin zoom the map draws no count bubbles while pubs or bars are off. */
export function hiddenOverviewCopy(hidden: readonly string[]) {
  const pubs = hidden.includes("pub");
  if (pubs && hidden.includes("bar")) return { title: "Pubs and bars are hidden", body: null, action: "Show both" };
  return pubs
    ? { title: "Pubs are hidden", body: "Zoom in to see bars.", action: "Show pubs" }
    : { title: "Bars are hidden", body: "Zoom in to see pubs.", action: "Show bars" };
}
