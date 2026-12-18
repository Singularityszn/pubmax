import type { CityId } from "@/lib/cities";
import { mapLocationWasExposed, TAB_VIEW_KEY } from "@/lib/mapLocationExposure";
import { validateMapViewport, type MapViewportSnapshot } from "@/lib/mobileShell";
import { safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";

export function readMapView(raw: unknown): MapViewportSnapshot | null {
  const view = validateMapViewport(raw);
  if (view && (raw as MapViewportSnapshot).openingPadding === true) view.openingPadding = true;
  return view;
}

// One replaceable view per tab. An older history entry cannot revive a cleared view.
export function lastMapView(cityId: CityId): MapViewportSnapshot | null {
  if (mapLocationWasExposed()) return null;
  try {
    const saved = JSON.parse(safeStorageGet(safeSessionStorage(), TAB_VIEW_KEY) ?? "null");
    return saved?.cityId === cityId ? readMapView(saved.view) : null;
  } catch { return null; }
}

export function rememberMapView(cityId: CityId, view: MapViewportSnapshot): void {
  if (mapLocationWasExposed()) return;
  try {
    safeSessionStorage()?.setItem(TAB_VIEW_KEY, JSON.stringify({ cityId, view }));
  } catch {
    // A blocked storage write must never interrupt the map.
  }
}
