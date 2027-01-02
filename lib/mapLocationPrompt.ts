import { MAP_LOCATION_EXPOSURE_EVENT, mapLocationAnsweredAt } from "@/lib/mapLocationExposure";
import { searchHasExplicitMapIntent } from "@/lib/mapUrlIntent";

const DISMISS_KEY = "pubmax:citySuggestDismiss:v1";
const CHANGE_EVENT = "pubmax:city-suggest-dismiss";
/** A phone keeps a tab for weeks, so "Not now" ends by the clock as well as with the tab. */
const VISIT_MS = 6 * 60 * 60 * 1000;

/** "reading" until the browser answers. "ask" also covers a browser that cannot say. */
type LocationPermission = "reading" | "ask" | "granted" | "denied";

let permission: LocationPermission = "reading";
let permissionRead = false;
let dismissedAtInMemory: number | null = null;

export function saveDataPreferred(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean };
    mozConnection?: { saveData?: boolean };
    webkitConnection?: { saveData?: boolean };
  };
  const conn = nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
  return Boolean(conn?.saveData);
}

function answeredThisVisit(now = Date.now()): boolean {
  const answeredAt = mapLocationAnsweredAt();
  if (answeredAt !== null && now - answeredAt < VISIT_MS) return true;
  if (dismissedAtInMemory !== null && now - dismissedAtInMemory < VISIT_MS) return true;
  if (typeof window === "undefined") return false;
  try {
    const raw = window.sessionStorage.getItem(DISMISS_KEY);
    // A bare "1" holds no time, so it lasts as long as the tab.
    return raw === "1" || (raw !== null && now - Number(raw) < VISIT_MS);
  } catch {
    return false;
  }
}

/** This visit has had its location question. The next visit asks again. */
export function settleMapLocationAsk(): void {
  if (typeof window === "undefined") return;
  dismissedAtInMemory = Date.now();
  try {
    window.sessionStorage.setItem(DISMISS_KEY, String(dismissedAtInMemory));
  } catch {
    // Storage may be unavailable while the page remains usable.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function setPermission(next: LocationPermission): void {
  if (permission === next) return;
  permission = next;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Reads the permission once and follows it. It never opens the browser's own question. */
function followPermission(): void {
  if (permissionRead) return;
  permissionRead = true;
  const query = navigator.permissions?.query?.({ name: "geolocation" });
  if (!query) {
    queueMicrotask(() => setPermission("ask"));
    return;
  }
  query.then((status) => {
    const follow = () => setPermission(status.state === "prompt" ? "ask" : status.state);
    follow();
    status.addEventListener?.("change", follow);
  }).catch(() => setPermission("ask"));
}

export function getMapLocationPermission(): LocationPermission {
  return permission;
}

/** The map still owes this visitor its location question, on any screen size. */
export function getMapLocationControlAvailable(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const path = window.location?.pathname ?? "";
  return (path === "/map" || path.startsWith("/map/")) &&
    !searchHasExplicitMapIntent(window.location.search) &&
    Boolean(navigator.geolocation) &&
    permission !== "granted" &&
    !answeredThisVisit();
}

export function getMapLocationControlServerSnapshot(): boolean {
  return false;
}

export function subscribeMapLocationControl(
  onStoreChange: () => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  followPermission();
  const handler = () => onStoreChange();
  const events = [CHANGE_EVENT, MAP_LOCATION_EXPOSURE_EVENT, "popstate"];
  for (const name of events) window.addEventListener(name, handler);
  return () => {
    for (const name of events) window.removeEventListener(name, handler);
  };
}
