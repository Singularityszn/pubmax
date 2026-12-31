import { useSyncExternalStore } from "react";

/** The settled map's name, and whether it left the city its page is about. */
type ShownPlace = { name: string; away: boolean };

/**
 * What the settled map shows, for the parts of the page that sit outside it.
 * Null on the server and until the map settles, so the document a search
 * engine reads keeps the name of its own map.
 */
let shown: ShownPlace | null = null;
const listeners = new Set<() => void>();

export function publishShownPlace(next: ShownPlace | null): void {
  if (next?.name === shown?.name && next?.away === shown?.away) return;
  shown = next;
  for (const notify of listeners) notify();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => { listeners.delete(onChange); };
}

export function useShownPlace(): ShownPlace | null {
  return useSyncExternalStore(subscribe, () => shown, () => null);
}
