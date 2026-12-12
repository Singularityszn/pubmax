import { useCallback, useEffect, useState } from "react";

import { MAP_SPLIT_LIST_DEBOUNCE_MS, type MapSplitListGroups } from "@/lib/mapSplitList";

const POINTER_HOLD_LIMIT_MS = 2_000;

export type MapSplitListPointerView = {
  groups: MapSplitListGroups;
  key: string;
  order: string;
  coverageNote: string | null;
  heldIsStale: boolean;
};

export function useMapSplitListPointerHold({
  current,
  pointerInside,
  pointerDown,
  loaded,
}: {
  current: MapSplitListPointerView;
  pointerInside: boolean;
  pointerDown: boolean;
  loaded: boolean;
}) {
  // Hold rendered rows during pointer interaction, except for explicit list actions.
  const [held, setHeld] = useState<MapSplitListPointerView | null>(null);
  const [expired, setExpired] = useState(false);
  if (!pointerInside && expired) setExpired(false);
  if (!loaded && held !== null) setHeld(null);
  if (pointerInside && !expired && loaded && held === null && current.groups.total > 0) {
    setHeld(current);
  }
  useEffect(() => {
    if (!pointerInside || pointerDown || held === null || held.groups === current.groups) return;
    const timer = setTimeout(() => {
      setHeld(null);
      setExpired(true);
    }, POINTER_HOLD_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [pointerInside, pointerDown, held, current.groups]);
  useEffect(() => {
    if (pointerInside || held === null) return;
    const timer = setTimeout(() => setHeld(null), MAP_SPLIT_LIST_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [pointerInside, held]);
  const release = useCallback(() => setHeld(null), []);
  return { displayed: held ?? current, release };
}
