import { requestMobileSheetDismiss } from "@/lib/mobileSheetDismiss";

/** Fired by a way off the route that lives outside the map. The open map answers for a route the reader made. */
export const MAP_ROUTE_DOOR_EVENT = "pubmax:map-route-door";
export type MapRouteDoor = {
  name: string;
  go: () => void;
  stays?: false;
} | {
  name: string;
  /** Answers with the new stops, if it can. The same door then replaces that route without a question, until a stop changes. */
  go: () => void | Promise<readonly string[] | undefined>;
  /** The route stays on the map until the new one has its stops. */
  stays: true;
};

/** Marks a history entry whose address the map wrote itself. */
export const CRAWL_URL_OWNER = "pubmaxCrawlUrl";
const ROUTE_PARAMS = ["mode", "pubs", "crawl", "alt", "routeDrink", "routeServing"] as const;

function mapHoldsRoute(door: MapRouteDoor | null): boolean {
  return typeof window !== "undefined"
    && !window.dispatchEvent(new CustomEvent(MAP_ROUTE_DOOR_EVENT, { cancelable: true, detail: door }));
}

/** Goes at once, unless the open map holds a route the reader made. The map then asks first. */
export function leaveMapRoute(door: MapRouteDoor): void {
  if (!mapHoldsRoute(door)) door.go();
}

/** True when the map stays open with the reader's route. Its sheets close, and the caller must not navigate. */
export function stayOnMapRoute(): boolean {
  if (!mapHoldsRoute(null)) return false;
  requestMobileSheetDismiss(() => {});
  return true;
}

/** Opens the price picker on the map that is already open. Its stops stay in the address. */
export function openMapPricePicker(): void {
  // The map writes a stop changed just before this to the address first.
  mapHoldsRoute(null);
  const live = new URLSearchParams(window.location.search);
  const next = new URLSearchParams({ log: "1" });
  const pubs = live.get("pubs");
  for (const key of ROUTE_PARAMS) {
    const value = live.get(key);
    if (pubs && value !== null) next.set(key, value);
  }
  // Without the mark, the map would take the address for a new route and fly to it.
  window.history.pushState(pubs ? { [CRAWL_URL_OWNER]: true } : null, "", `/map?${next}`);
}
