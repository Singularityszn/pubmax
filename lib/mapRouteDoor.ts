import { requestMobileSheetDismiss } from "@/lib/mobileSheetDismiss";

/** Fired by a way off the route that lives outside the map. The open map answers for a route the reader made. */
export const MAP_ROUTE_DOOR_EVENT = "pubmax:map-route-door";
export type MapRouteDoor = { name: string; go: () => void };

function mapHoldsRoute(door: MapRouteDoor | null): boolean {
  return typeof window !== "undefined"
    && !window.dispatchEvent(new CustomEvent(MAP_ROUTE_DOOR_EVENT, { cancelable: true, detail: door }));
}

/** The question's name for a route that a planner makes. Making it again over its own untouched stops does not ask. */
export const NEW_PLAN = "A new plan";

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
