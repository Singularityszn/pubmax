import type { Route } from "next";

type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type TabRoute = { owner: string | null; href: string };

/** The route the reader made on this tab's map. It names who made it: an account, or null for a guest. */
export const TAB_ROUTE_KEY = "pubmax:tab-route:v1";

function held(session: TabStorage | null): TabRoute | null {
  try {
    const route = JSON.parse(session?.getItem(TAB_ROUTE_KEY) ?? "null") as TabRoute | null;
    return typeof route?.href === "string" && /^\/map[/?]/.test(route.href) ? route : null;
  } catch { return null; }
}

/** The map that brings the route back, for the person who made it and nobody else. */
export function readTabRoute(session: TabStorage | null, owner: string | null): Route | null {
  const route = held(session);
  return route?.owner === owner ? route.href as Route : null;
}

export function keepTabRoute(session: TabStorage | null, owner: string | null, href: string | null): void {
  try {
    // The same route, opened again by its address, still belongs to the account that made it.
    const route = held(session);
    if (href !== null && route?.href === href && route.owner !== null && route.owner !== owner) return;
    if (href === null) session?.removeItem(TAB_ROUTE_KEY);
    else session?.setItem(TAB_ROUTE_KEY, JSON.stringify({ owner, href } satisfies TabRoute));
  } catch { /* Without storage, the address and Back still hold the route. */ }
}
