import { safeLocalStorage, safeSessionStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";

export const TAB_VIEW_KEY = "pubmax:tab-view:v1";
// A boolean, never coordinates. It outlives a reload so the tab view stays off for the tab.
const TAB_LOCATION_ASKED_KEY = "pubmax:tab-location-asked:v1";
/** "1": the next plain map visit opens on London's own view (lib/mapReturnOpening.ts). "0": a location request ended that. */
export const MAP_OPENS_ON_LONDON_KEY = "pubmax:map-opens-on-london:v1";

/** The document remembers exposure only as a boolean, never as coordinates. */
export const MAP_LOCATION_EXPOSURE_EVENT = "pubmax:map-location-exposure";

type ExposureWindow = Window & { __pubmaxMapLocationExposed?: boolean };

export function mapLocationWasExposed(): boolean {
  return typeof window !== "undefined" && (window as ExposureWindow).__pubmaxMapLocationExposed === true;
}

let askedAt: number | null = null;
let positionFound = false;

/** When the location offer was last answered here, or null. A position in hand needs no later offer. */
export function mapLocationAnsweredAt(): number | null {
  return positionFound ? Infinity : askedAt;
}

/** True once this tab has asked for the reader's location, in this document or before a reload. */
export function tabLocationWasAsked(): boolean {
  return mapLocationWasExposed() || safeStorageGet(safeSessionStorage(), TAB_LOCATION_ASKED_KEY) === "1";
}

export function withdrawLondonOpening(): void {
  try { safeLocalStorage()?.setItem(MAP_OPENS_ON_LONDON_KEY, "0"); } catch {
    // A full store can still drop the old answer.
    safeStorageRemove(safeLocalStorage(), MAP_OPENS_ON_LONDON_KEY);
  }
}

export function markMapLocationExposure(): void {
  if (typeof window === "undefined") return;
  (window as ExposureWindow).__pubmaxMapLocationExposed = true;
  askedAt = Date.now();
  const storage = safeSessionStorage();
  safeStorageRemove(storage, TAB_VIEW_KEY);
  try { storage?.setItem(TAB_LOCATION_ASKED_KEY, "1"); } catch {
    // The document flag still blocks saves until the tab reloads.
  }
  withdrawLondonOpening();
  window.dispatchEvent(new Event(MAP_LOCATION_EXPOSURE_EVENT));
}

// Every location request in the app goes through these two functions (an ESLint rule fences the
// direct calls). The tab view is erased before the browser answers, so a refusal, a failure and a
// grant all end it alike.
export function requestCurrentPosition(
  success: PositionCallback,
  error?: PositionErrorCallback | null,
  options?: PositionOptions,
  geolocation: Pick<Geolocation, "getCurrentPosition"> = navigator.geolocation,
): void {
  markMapLocationExposure();
  // A request with no time to wait reads the stored position, so the watches can go on.
  if (options?.timeout !== 0) renewLocationWatches();
  geolocation.getCurrentPosition((position) => { positionFound = true; success(position); }, error, options);
}

const runningWatches = new Set<() => void>();

/** Starts a watch and returns its stop. */
export function watchCurrentPosition(
  success: PositionCallback,
  error?: PositionErrorCallback | null,
  options?: PositionOptions,
  geolocation: Pick<Geolocation, "watchPosition" | "clearWatch"> = navigator.geolocation,
): () => void {
  markMapLocationExposure();
  let id: number | null = null;
  // Until the first answer the browser may still be asking the person, so the watch stays as it is.
  let heard = false;
  const start = () => {
    id = geolocation.watchPosition(
      (position) => { heard = true; positionFound = true; success(position); },
      (failure) => {
        heard = true;
        if (failure.code === 1) runningWatches.delete(renew);
        error?.(failure);
      },
      options,
    );
  };
  const letGo = () => {
    if (id !== null) geolocation.clearWatch(id);
    id = null;
  };
  const renew = () => {
    if (!heard) return;
    letGo();
    queueMicrotask(() => { if (id === null && runningWatches.has(renew)) start(); });
  };
  renewLocationWatches();
  runningWatches.add(renew);
  start();
  return () => {
    runningWatches.delete(renew);
    letGo();
  };
}

/**
 * While any watch runs, Chrome holds a request for a new position, or a new
 * watch, until the reader moves. A reader who stands still would only get a
 * timeout. Every watch lets go, then starts again after the request.
 */
export function renewLocationWatches(): void {
  for (const renew of [...runningWatches]) renew();
}
