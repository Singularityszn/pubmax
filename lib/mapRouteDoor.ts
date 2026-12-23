import type { Route } from "next";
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

/** Stamps an entry whose address the map wrote itself, so the map does not read it as a new walking-route link. */
export const MAP_ROUTE_ENTRY = "pubmaxCrawlUrl";

type RouteOwner = "unsettled" | "guest" | "account";
let held: { href: string; stops: string; owner: RouteOwner; account: AbortSignal; mapOpen: boolean } | null = null;
const listeners = new Set<() => void>();

function currentOwner(): RouteOwner {
  const supabase = readProviderAuthState("supabase");
  if (supabase === "authenticated" || readProviderAuthState("clerk") === "authenticated") return "account";
  return supabase === "signed-out" ? "guest" : "unsettled";
}

/** Runs before every other listener here. A guest who signs in brings the route into that account. */
function settleRouteOwner(): void {
  if (held?.owner === "unsettled") held = { ...held, owner: currentOwner() };
  else if (held?.owner === "guest" && held.account.aborted) {
    held = { ...held, owner: "account", account: readProviderAnsweredAccountSignal() };
  }
}
subscribeProviderIdentityRevision(settleRouteOwner);

function changeHeld(next: typeof held): void {
  const before = heldMapRoute();
  held = next;
  if (before !== heldMapRoute()) for (const listener of listeners) listener();
}

/** The open map gives the route the reader made, or null. A new filter or an open pub does not make it another person's route. */
export function holdMapRoute(route: { href: string; stops: string } | null): void {
  const owned = held?.mapOpen && held.stops === route?.stops
    ? held : { owner: currentOwner(), account: readProviderAnsweredAccountSignal() };
  changeHeld(route && { ...route, owner: owned.owner, account: owned.account, mapOpen: true });
}

/** The map has gone. Its route stays for another page to open again. */
export function closeHeldMapRoute(): void {
  if (held) changeHeld({ ...held, mapOpen: false });
}

/** An open map still shows its stops, so it keeps them. After it closes, the route goes when its account leaves. */
export function heldMapRoute(): string | null {
  return held && (held.mapOpen || !held.account.aborted) ? held.href : null;
}

/** The map's drink choice. "Log a pint" leaves it behind, or the map opens that drink's price form. */
const DRINK_LENS_PARAMS = ["drink", "drinkMax", "brand", "sub", "topshelf", "cocktails"];

/** The map and the pint picker need no other route, so they open on the one the reader made, on its own city's map. */
export function mapDoorWithRoute(door: string, route = heldMapRoute()): Route {
  if (route && door === "/map") return route as Route;
  if (!route || door !== "/map?log=1") return door as Route;
  const [path, search] = route.split("?");
  const params = new URLSearchParams(search);
  for (const key of DRINK_LENS_PARAMS) params.delete(key);
  params.set("log", "1");
  return `${path}?${params}` as Route;
}

function subscribeHeldMapRoute(listener: () => void): () => void {
  listeners.add(listener);
  const leaveAccount = subscribeProviderIdentityRevision(listener);
  return () => { listeners.delete(listener); leaveAccount(); };
}

export function useHeldMapRoute(): string | null {
  return useSyncExternalStore(subscribeHeldMapRoute, heldMapRoute, () => null);
}
