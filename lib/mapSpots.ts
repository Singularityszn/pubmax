import type { CityId } from "@/lib/cities";
import { readMapView } from "@/lib/mapHistoryCamera";
import type { MapViewportSnapshot } from "@/lib/mobileShell";
import { safeLocalStorage, safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";

export type MapSpot = { name: string; view: MapViewportSnapshot };

function spotStore(owner: string | null, cityId: CityId) {
  return {
    storage: owner ? safeLocalStorage() : safeSessionStorage(),
    key: `pubmax:map-spots:v1:${owner ?? "guest"}:${cityId}`,
  };
}

export function readMapSpots(owner: string | null, cityId: CityId): MapSpot[] {
  const { storage, key } = spotStore(owner, cityId);
  try {
    const rows: unknown = JSON.parse(safeStorageGet(storage, key) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row) => {
      const view = readMapView(row?.view);
      const name = typeof row?.name === "string" ? row.name.trim() : "";
      return view && name && name.length <= 60 ? [{ name, view }] : [];
    });
  } catch { return []; }
}

export function saveMapSpots(owner: string | null, cityId: CityId, spots: MapSpot[]): boolean {
  const { storage, key } = spotStore(owner, cityId);
  if (!storage) return false;
  try {
    if (spots.length) storage.setItem(key, JSON.stringify(spots));
    else storage.removeItem(key);
    return true;
  } catch { return false; }
}
