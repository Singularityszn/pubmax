/** What the place under a point is called, or null when none is close enough. */
export type NameAt = (
  center: readonly [lng: number, lat: number],
  viewKm: number,
  options?: { areas?: boolean },
) => string | null;

/**
 * The place names around a point, one half-degree cell at a time (about 55 km
 * by 30 km), built by scripts/build_uk_place_names.mjs. The point itself stays
 * on the device: a request names only its cell. The code that reads and searches
 * a cell loads with the first one, so a map that needs no name never pays for it.
 */
const CELL_DEGREES = 0.5;

const held = new Map<string, NameAt>();
const reading = new Map<string, Promise<NameAt | null>>();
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
export function heldPlaceNames(cellId: string): NameAt | null {
  return held.get(cellId) ?? null;
}

/** Resolves to the cell's names, or to null when they cannot be read. A failed read is asked again. */
export function loadPlaceNames(cellId: string): Promise<NameAt | null> {
  const known = held.get(cellId);
  if (known) return Promise.resolve(known);
  const pending = reading.get(cellId);
  if (pending) return pending;
  const read = import("@/lib/localPlaceName")
    .then(({ readPlaceNames }) => readPlaceNames(cellId))
    .then((nameAt) => {
      held.set(cellId, nameAt);
      for (const notify of listeners) notify();
      return nameAt;
    })
    .catch(() => null)
    .finally(() => { reading.delete(cellId); });
  reading.set(cellId, read);
  return read;
}
