import { useSyncExternalStore } from "react";

import { AREA_VIEW_KM, localPlaceName } from "@/lib/localPlaceName";
import { loadPlaceNames, placeNameCellId } from "@/lib/placeNameCells";

type ReaderPlace = { lat: number; lng: number; name: string | null };

/** Where the reader stands and what that place is called. It lives in memory only. */
let place: ReaderPlace | null = null;
const listeners = new Set<() => void>();

function publish(next: ReaderPlace): void {
  place = next;
  for (const notify of listeners) notify();
}

export function noteReaderPlace({ lat, lng }: { lat: number; lng: number }): void {
  const asked: ReaderPlace = { lat, lng, name: null };
  publish(asked);
  void loadPlaceNames(placeNameCellId([lng, lat])).then((rows) => {
    const name = localPlaceName(rows, [lng, lat], AREA_VIEW_KM);
    if (name && place === asked) publish({ lat, lng, name });
  });
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => { listeners.delete(onChange); };
}

export function useReaderPlace(): ReaderPlace | null {
  return useSyncExternalStore(subscribe, () => place, () => null);
}
