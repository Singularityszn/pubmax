import { AREA_VIEW_KM } from "@/lib/mapViewReach";
import { loadPlaceNames, placeNameCellId } from "@/lib/placeNameCells";

/** What the place the reader stands in is called, or null when it cannot be read. */
export async function readerPlaceName(point: readonly [lng: number, lat: number]): Promise<string | null> {
  const nameAt = await loadPlaceNames(placeNameCellId(point));
  return nameAt?.(point, AREA_VIEW_KM) ?? null;
}
