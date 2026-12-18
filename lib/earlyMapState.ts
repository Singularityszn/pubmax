const EARLY_MAP_READY_EVENT = "pubmax:early-map-ready";

type EarlyMapWindow = Window & {
  __pubmaxEarlyMap?: {
    revealed?: boolean;
    paintedAt?: number | null;
  } | null;
};

let latchedEarlyMapReady = false;

export function markEarlyMapReady(): void {
  if (latchedEarlyMapReady) return;
  latchedEarlyMapReady = true;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(EARLY_MAP_READY_EVENT));
  }
}

export function hasEarlyMapRevealed(): boolean {
  if (latchedEarlyMapReady) return true;
  if (typeof window === "undefined") return false;
  const win = window as EarlyMapWindow;
  if (
    win.__pubmaxEarlyMap?.revealed ||
    document.documentElement.dataset.earlyMap === "ready"
  ) {
    latchedEarlyMapReady = true;
    return true;
  }
  return false;
}

export function earlyMapPaintedAt(): number | null {
  if (typeof window === "undefined") return null;
  const value = (window as EarlyMapWindow).__pubmaxEarlyMap?.paintedAt;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function subscribeEarlyMapRevealed(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(EARLY_MAP_READY_EVENT, onChange);
  return () => window.removeEventListener(EARLY_MAP_READY_EVENT, onChange);
}
