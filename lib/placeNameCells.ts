import type { PlaceNameRow } from "@/lib/localPlaceName";

/**
 * The place names around a point, one half-degree cell at a time (about 55 km
 * by 30 km), built by scripts/build_uk_place_names.mjs. The point itself stays
 * on the device: a request names only its cell.
 */
const CELL_DEGREES = 0.5;
const NAMES_PATH = "/data/uk_place_names/";
const NO_NAMES: readonly PlaceNameRow[] = [];

const held = new Map<string, readonly PlaceNameRow[]>();
const reading = new Map<string, Promise<readonly PlaceNameRow[]>>();
const listeners = new Set<() => void>();

export function placeNameCellId([lng, lat]: readonly [number, number]): string {
  const corner = (degrees: number) => Math.floor(degrees / CELL_DEGREES) * CELL_DEGREES;
  return `${corner(lat)}_${corner(lng)}`;
}

export function subscribePlaceNames(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => { listeners.delete(onChange); };
}

/** The cell's names, or null while nobody has read them. */
export function heldPlaceNames(cellId: string): readonly PlaceNameRow[] | null {
  return held.get(cellId) ?? null;
}

/** Resolves to the cell's names, or to none when they cannot be read. A failed read is asked again. */
export function loadPlaceNames(cellId: string): Promise<readonly PlaceNameRow[]> {
  const known = held.get(cellId);
  if (known) return Promise.resolve(known);
  const pending = reading.get(cellId);
  if (pending) return pending;
  const read = import("@/public/data/uk_place_names/index.json")
    .then(async ({ cells }): Promise<readonly PlaceNameRow[]> => {
      // The sea has no file.
      if (!cells.includes(cellId)) return NO_NAMES;
      const response = await fetch(`${NAMES_PATH}${cellId}.json`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json() as readonly PlaceNameRow[];
    })
    .then((rows) => {
      held.set(cellId, rows);
      for (const notify of listeners) notify();
      return rows;
    })
    .catch(() => NO_NAMES)
    .finally(() => { reading.delete(cellId); });
  reading.set(cellId, read);
  return read;
}
