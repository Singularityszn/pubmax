// A place in the map's camera controls for buttons that other code draws.
// Sharing one stack is what keeps them off each other at any text size.

import { useEffect, useSyncExternalStore } from "react";

let slot: HTMLElement | null = null;
let wanted = 0;
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setMapCameraSlot(node: HTMLElement | null): void {
  slot = node;
  changed();
}

export function useMapCameraSlotWanted(): boolean {
  return useSyncExternalStore(subscribe, () => wanted > 0, () => false);
}

/** The slot, or null until the controls are drawn. */
export function useMapCameraSlot(want: boolean): HTMLElement | null {
  useEffect(() => {
    if (!want) return;
    wanted += 1;
    changed();
    return () => { wanted -= 1; changed(); };
  }, [want]);
  return useSyncExternalStore(subscribe, () => slot, () => null);
}
