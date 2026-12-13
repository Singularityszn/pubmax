import { useCallback, useEffect, useState } from "react";

import { MAP_SPLIT_LIST_DEBOUNCE_MS, type MapSplitListGroups } from "@/lib/mapSplitList";

export type MapSplitListPointerView = {
  groups: MapSplitListGroups;
  key: string;
  order: string;
  coverageNote: string | null;
  heldIsStale: boolean;
};

export function useMapSplitListPointerHold<View extends { groups: { total: number } }>({
  current,
  pointerInside,
  loaded,
  releaseKey,
  canHold = true,
}: {
  current: View;
  pointerInside: boolean;
  loaded: boolean;
  releaseKey?: unknown;
  canHold?: boolean;
}) {
  // Hold rendered rows during pointer interaction, except for explicit list actions.
  const [held, setHeld] = useState<{ view: View; key: unknown } | null>(null);
  const stale = held !== null && held.key !== releaseKey;
  if (stale) setHeld(null);
  if (!loaded && held !== null) setHeld(null);
  if (pointerInside && loaded && canHold && held === null && current.groups.total > 0) {
    setHeld({ view: current, key: releaseKey });
  }
  useEffect(() => {
    if (pointerInside || held === null) return;
    const timer = setTimeout(() => setHeld(null), MAP_SPLIT_LIST_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [pointerInside, held]);
  const release = useCallback(() => setHeld(null), []);
  return { displayed: !stale && held ? held.view : current, release };
}
