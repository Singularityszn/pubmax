import { useSyncExternalStore } from "react";

import { readProviderAnsweredAccountSignal, readProviderAuthState, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { requestMobileSheetDismiss } from "@/lib/mobileSheetDismiss";

/** Fired by a way off the route that lives outside the map. The open map answers for a route the reader made. */
export const MAP_ROUTE_DOOR_EVENT = "pubmax:map-route-door";
export type MapRouteDoor = { name: string; go: () => void };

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

/** Stamps an entry whose address the map wrote itself, so the map does not read it as a new walking-route link. */
export const MAP_ROUTE_ENTRY = "pubmaxCrawlUrl";

let held: { href: string; account: AbortSignal; guest: boolean } | null = null;
const listeners = new Set<() => void>();

/** The map gives the address of the route the reader made, or null. It outlives the map, so another page can open it again. */
export function holdMapRoute(href: string | null): void {
  const before = held?.href;
  held = href === null ? null : {
    href,
    account: readProviderAnsweredAccountSignal(),
    guest: readProviderAuthState("supabase") === "signed-out" && readProviderAuthState("clerk") !== "authenticated",
  };
  if (before !== held?.href) for (const listener of listeners) listener();
}

/** A guest keeps the route through their sign-in. The route of an account goes when that account leaves. */
export function heldMapRoute(): string | null {
  return held && (held.guest || !held.account.aborted) ? held.href : null;
}

function subscribeHeldMapRoute(listener: () => void): () => void {
  listeners.add(listener);
  const leaveAccount = subscribeProviderIdentityRevision(listener);
  return () => { listeners.delete(listener); leaveAccount(); };
}

export function useHeldMapRoute(): string | null {
  return useSyncExternalStore(subscribeHeldMapRoute, heldMapRoute, () => null);
}
