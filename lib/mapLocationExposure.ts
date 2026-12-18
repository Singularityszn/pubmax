import { safeSessionStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";

export const TAB_VIEW_KEY = "pubmax:tab-view:v1";
// A boolean, never coordinates. It outlives a reload so the tab view stays off for the tab.
const TAB_LOCATION_ASKED_KEY = "pubmax:tab-location-asked:v1";

/** The document remembers exposure only as a boolean, never as coordinates. */
export const MAP_LOCATION_EXPOSURE_EVENT = "pubmax:map-location-exposure";

type ExposureWindow = Window & { __pubmaxMapLocationExposed?: boolean };

export function mapLocationWasExposed(): boolean {
  return typeof window !== "undefined" && (window as ExposureWindow).__pubmaxMapLocationExposed === true;
}

/** True once this tab has asked for the reader's location, in this document or before a reload. */
export function tabLocationWasAsked(): boolean {
  return mapLocationWasExposed() || safeStorageGet(safeSessionStorage(), TAB_LOCATION_ASKED_KEY) === "1";
}

export function markMapLocationExposure(): void {
  if (typeof window === "undefined") return;
  (window as ExposureWindow).__pubmaxMapLocationExposed = true;
  const storage = safeSessionStorage();
  safeStorageRemove(storage, TAB_VIEW_KEY);
  try { storage?.setItem(TAB_LOCATION_ASKED_KEY, "1"); } catch {
    // The document flag still blocks saves until the tab reloads.
  }
  try { window.dispatchEvent(new Event(MAP_LOCATION_EXPOSURE_EVENT)); } catch {
    // The boolean still prevents a later mount from saving its camera.
  }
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
  geolocation.getCurrentPosition(success, error, options);
}

export function watchCurrentPosition(
  success: PositionCallback,
  error?: PositionErrorCallback | null,
  options?: PositionOptions,
  geolocation: Pick<Geolocation, "watchPosition"> = navigator.geolocation,
): number {
  markMapLocationExposure();
  return geolocation.watchPosition(success, error, options);
}
