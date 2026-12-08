import type { Route } from "next";

export type PrimaryNavKey = "map" | "now" | "social";

type PrimaryNavDoor = {
  key: PrimaryNavKey;
  href: Route;
  label: string;
  match: string[];
};

export type PrimaryNavItem = PrimaryNavDoor;

/**
 * The routes Social owns: its canonical shell plus the retired aliases that
 * still render or 308 there, so a reader on /feed or /stories sees the
 * Social tab lit.
 *
 * /crawls is NOT one of them. It renders a page of its own, the walkable
 * route packs, and every door into it is a planning door. So it lights
 * Tonight, the way a shared plan at /plan/<id> does.
 */
const SOCIAL_NAV_MATCH: readonly string[] = [
  "/social",
  "/discover",
  "/drinks",
  "/feed",
  "/stories",
];

/** The planning routes: the composer, a shared plan and the crawl routes. */
const PLAN_NAV_MATCH: readonly string[] = ["/plan", "/crawls"];

/**
 * The three destinations every bar carries: the phone dock and the desktop
 * row. Plan is reached from Tonight and the map's plan door, so the planning
 * routes light Tonight. You is the avatar in the top corner. Spoons and the
 * other pages live in the header's More menu.
 *
 * Out IS Tonight: /out 308s to /tonight at the edge (proxy.ts), and the page
 * carries the Tomorrow and Weekend listings. The city picker at /places is a
 * setting reached from the map's city chip, not a destination.
 *
 * The `now` key carries the Tonight label on every bar. Vibes stays inside
 * the page as a curated-crawls filter. Main links use useNowHref.
 * The hook owns the automatic default and the stable server fallback.
 */
export const PRIMARY_NAV_ITEMS: readonly PrimaryNavItem[] = [
  // Explore is the map: the word says what a reader does there. The key and
  // the route stay `map` and /map.
  { key: "map", href: "/map", label: "Explore", match: ["/map"] },
  { key: "now", href: "/tonight", label: "Tonight", match: ["/today", "/tonight", ...PLAN_NAV_MATCH] },
  // Social owns its shell and its retired aliases (SOCIAL_NAV_MATCH). The label
  // here is the launched name; a bar names it through primaryNavLabel.
  { key: "social", href: "/social", label: "Social", match: [...SOCIAL_NAV_MATCH] },
] as const;

/** The phone dock opens Explore on the map's explore view, and lights it for the nearby list. */
export const PHONE_NAV_ITEMS: readonly PrimaryNavDoor[] = PRIMARY_NAV_ITEMS.map((item) =>
  item.key === "map" ? { ...item, href: "/map#explore", match: ["/nearby", "/near", ...item.match] } : item,
);

/**
 * The name a bar prints for a primary destination. Social is named for its
 * launch state ("Social preview" while the friends launch is rolled back), so
 * no bar names it more plainly than the page it opens.
 */
export function primaryNavLabel(item: { key: string; label: string }, socialLabel: string): string {
  return item.key === "social" ? socialLabel : item.label;
}

const MOMENT_NAV_ACTION = {
  key: "moment",
  href: "/moment",
  label: "Moment",
} as const;

export type MomentReturnTarget = Route;

const BLOCKED_MOMENT_RETURN_PREFIXES = ["/api", "/admin", "/auth", "/moment"];

/**
 * Path-prefix active matching for primary nav destinations. "/" only matches
 * the home route exactly (every path starts with "/").
 */
export function navPathMatches(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) =>
    prefix === "/"
      ? pathname === "/"
      : pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/** Which durable primary destination owns `pathname`, if any. */
export function primaryNavKeyForPath(pathname: string): PrimaryNavKey | undefined {
  return PRIMARY_NAV_ITEMS.find((item) => navPathMatches(pathname, item.match))?.key;
}

export function safeMomentReturnTo(value: string | null | undefined): MomentReturnTarget {
  if (!value) return "/map";
  if (!value.startsWith("/") || value.startsWith("//")) return "/map";
  try {
    const url = new URL(value, "https://pubmaxxing.com");
    if (url.origin !== "https://pubmaxxing.com") return "/map";
    if (BLOCKED_MOMENT_RETURN_PREFIXES.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))) return "/map";
    // Same-origin path outside the blocked prefixes, checked above.
    return `${url.pathname}${url.search}${url.hash}` as Route;
  } catch {
    return "/map";
  }
}

export function momentHref(returnTo: string | null | undefined): Route {
  return `${MOMENT_NAV_ACTION.href}?returnTo=${encodeURIComponent(safeMomentReturnTo(returnTo))}`;
}

/**
 * Where "back" is, read off the live address bar.
 *
 * Read at the action boundary because the Map's native-history writes can
 * precede the router's next render. The router value is the fallback before
 * a browser location exists.
 */
export function returnToFromLocation(
  location: { pathname?: string; search?: string } | null | undefined,
  fallback: string,
): string {
  const pathname = location?.pathname;
  if (!pathname || !pathname.startsWith("/")) return fallback;
  return `${pathname}${location?.search ?? ""}`;
}
