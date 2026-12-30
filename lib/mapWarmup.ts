import type { Route } from "next";
import { MOBILE_MEDIA_QUERY } from "@/lib/breakpoints";
import { getCity } from "@/lib/cities";
import { takeEarlyWarmJson } from "@/lib/mapEarlyWarm";
import { guessedCoreShardUrl, manifestPathFor, MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { mapLinkSearch } from "@/lib/mapLinkTags";

type MapWarmConnection = {
  saveData?: boolean;
  effectiveType?: string;
};

type MapWarmFetchInit = {
  cache?: "force-cache";
};

export type MapWarmDeps = {
  fetch: (url: string, init?: MapWarmFetchInit) => Promise<unknown>;
  navigator: unknown;
  paths: readonly string[];
  seen?: Set<string>;
};

type MapCanvasWarmState = {
  status: "idle" | "scheduled" | "loaded";
};

export type MapCanvasWarmDeps = {
  navigator: unknown;
  schedule: (callback: () => void) => void;
  load: () => Promise<unknown>;
  state: MapCanvasWarmState;
};

const BLOCKED_EFFECTIVE_TYPES = new Set(["slow-2g", "2g"]);
const sessionSeen = new Set<string>();

// The foreground venue loaders read every city's manifest and core under a
// `?v=<revision>` key, so a warm must use the same URL to be reused.
// Local builds keep their bare keys.
function venueWarmRequestPath(path: string): string {
  if (MAP_DATA_REVISION === "local") return path;
  return `${path}?v=${encodeURIComponent(MAP_DATA_REVISION)}`;
}

/**
 * The venue index supplies the first pins. Hover, focus and touch can all
 * precede a cancelled navigation. Leave optional layers to the canvas.
 */
export function warmPathsForMapHref(
  href: string,
  { includeOverlays = true }: { includeOverlays?: boolean } = {},
): readonly string[] {
  const path = href.split("?")[0] || href;
  const city = getCity(/^\/map\/([^/]+)\/?$/.exec(path)?.[1]);
  const paths = [manifestPathFor(city.slimVenuesPath), guessedCoreShardUrl(city.slimVenuesPath)].map(venueWarmRequestPath);
  if (includeOverlays && city.poisPath) paths.push(city.poisPath);
  if (includeOverlays && city.transitLinesPath) paths.push(city.transitLinesPath);
  return paths;
}

export function shouldWarmMapIntent(nav: unknown): boolean {
  if (!nav || typeof nav !== "object") return false;

  const connection = (nav as { connection?: unknown }).connection;
  if (!connection) return true;
  if (typeof connection !== "object") return true;

  const { saveData, effectiveType } = connection as MapWarmConnection;
  if (saveData === true) return false;
  return !(
    typeof effectiveType === "string" && BLOCKED_EFFECTIVE_TYPES.has(effectiveType)
  );
}

export function mapPanelWarmup(nav: Navigator): "off" | "serial" | "parallel" {
  if (!nav.onLine || !shouldWarmMapIntent(nav)) return "off";
  const { connection } = nav as Navigator & { connection?: MapWarmConnection };
  return connection?.effectiveType === "3g" ? "serial" : "parallel";
}

export function opensOnPhoneMap(): boolean {
  return !mapLinkSearch(window.location.search) && Boolean(window.matchMedia?.(MOBILE_MEDIA_QUERY).matches);
}

export function warmMapIntentData({
  fetch: doFetch,
  navigator: nav,
  paths,
  seen,
}: MapWarmDeps): void {
  if (!shouldWarmMapIntent(nav)) return;

  for (const path of paths) {
    if (seen?.has(path)) continue;
    seen?.add(path);
    if (takeEarlyWarmJson(path.split("?")[0] ?? path) !== undefined) continue;

    try {
      void Promise.resolve(doFetch(path, { cache: "force-cache" })).catch(() => {
        // Best-effort warmup only. Navigation must never depend on it.
      });
    } catch {
      // Best-effort warmup only. Navigation must never depend on it.
    }
  }
}

/**
 * Loads the MapLibre canvas chunk with the caller's schedule on eligible connections.
 * State lives outside this helper so a later map intent can retry a failed chunk request.
 */
export function scheduleMapCanvasWarmup({
  navigator: nav,
  schedule,
  load,
  state,
}: MapCanvasWarmDeps): void {
  if (state.status !== "idle" || !shouldWarmMapIntent(nav)) return;
  state.status = "scheduled";
  try {
    schedule(() => {
      if (!shouldWarmMapIntent(nav)) {
        state.status = "idle";
        return;
      }
      try {
        void Promise.resolve(load()).then(
          () => {
            state.status = "loaded";
          },
          () => {
            state.status = "idle";
          },
        );
      } catch {
        state.status = "idle";
      }
    });
  } catch {
    state.status = "idle";
  }
}

/** Shared route-history limit for landing CTAs, IntentLink and the tab bar. */
const MAX_WARMED_ROUTES = 128;
const warmedRoutes = new Set<string>();
// Match next.config.mjs's static router-cache window, including router.prefetch.
const ROUTE_WARM_TTL_MS = 300_000;
type RouteWarmExpiry = { at: number; whole: boolean };
const routeWarmExpiries = new WeakMap<Set<string>, Map<string, RouteWarmExpiry>>();
const mapCanvasWarmState: MapCanvasWarmState = { status: "idle" };

// Keep mapCanvasEntry exclusive to the map route. Importing it from the tab
// bar makes Turbopack send the map shell's modules again on a direct visit.
type CanvasModule = typeof import("@/components/PubMapCanvas");
let canvas: Promise<CanvasModule> | undefined;

function startCanvas(load: () => Promise<CanvasModule>) {
  const request = load();
  canvas = request;
  void request.catch(() => {
    if (canvas === request) canvas = undefined;
  });
  return request;
}

// A tab warmup or a previous visit may still be downloading the canvas.
// Only a new visit can replace a stalled request. Never retry on a timer alone.
export async function loadRouteCanvas(load: () => Promise<CanvasModule>): Promise<CanvasModule> {
  const pending = canvas;
  if (!pending) return startCanvas(load);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, 2_000);
  });
  try {
    const ready = await Promise.race([pending.catch(() => undefined), stalled]);
    if (ready) return ready;
    if (canvas === pending) canvas = undefined;
    return canvas ?? startCanvas(load);
  } finally {
    clearTimeout(timer);
  }
}

function warmMapCanvasModule(): void {
  if (typeof window === "undefined") return;
  scheduleMapCanvasWarmup({
    navigator: typeof navigator !== "undefined" ? navigator : undefined,
    schedule: (callback) => {
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(callback, { timeout: 2_000 });
        return;
      }
      // Browsers without requestIdleCallback still get a background window
      // rather than competing with source-page hydration.
      globalThis.setTimeout(callback, 2_000);
    },
    load: () => canvas ?? startCanvas(() => import("@/components/PubMapCanvas")),
    state: mapCanvasWarmState,
  });
}

export type MapRoutePrefetcher = {
  prefetch(href: Route, options?: { kind?: "full"; onInvalidate?: () => void }): void;
};

/**
 * Prefetch each retained App Router href once per cache window. Map destinations also warm
 * the venue index needed for the first pins.
 * The exact current path and query are skipped, so intent on the active link
 * schedules no canvas warm, data warm or warmed-route entry.
 * Best-effort only — navigation never depends on success.
 */
export function warmNavRoute<T extends string>(
  router: MapRoutePrefetcher,
  href: Route<T>,
  seen: Set<string> = warmedRoutes,
  // A route that renders per request prefetches only its shell unless the whole page is asked for.
  whole = false,
): void {
  // A fragment never reaches the server, so it is no part of what to warm.
  // Prefetching the hash-bearing URL also keyed the router cache under an
  // address the click then had to reconcile, and the landed URL lost its
  // fragment: the price receipt's "See your impact" link stopped scrolling to
  // the contribution card it names.
  // The query stays: it names a different destination. The path part of a
  // Route is itself a Route.
  const prefetchHref = href.split("#")[0] as Route | undefined;
  if (!prefetchHref) return;
  if (
    typeof window !== "undefined" &&
    window.location &&
    prefetchHref === `${window.location.pathname}${window.location.search}`
  ) return;
  const pathname = prefetchHref.split("?")[0] ?? prefetchHref;
  const isMapRoute = pathname === "/map" || pathname.startsWith("/map/");
  if (isMapRoute) warmMapCanvasModule();
  const expiries = routeWarmExpiries.get(seen) ?? new Map<string, RouteWarmExpiry>();
  routeWarmExpiries.set(seen, expiries);
  const now = Date.now();
  const previous = expiries.get(prefetchHref);
  // A cached shell does not stand in for the whole page. The whole page stands in for its shell.
  if (seen.has(prefetchHref) && previous && now < previous.at && (previous.whole || !whole)) return;
  const expiry = { at: now + ROUTE_WARM_TTL_MS, whole };
  try {
    // eslint-disable-next-line no-restricted-syntax -- MapRoutePrefetcher.prefetch is not generic
    router.prefetch(prefetchHref, {
      ...(whole ? { kind: "full" as const } : {}),
      onInvalidate: () => {
        if (expiries.get(prefetchHref) !== expiry) return;
        expiries.delete(prefetchHref);
        seen.delete(prefetchHref);
      },
    });
    // Only mark warmed AFTER a successful prefetch call — a throw here (dev
    // HMR, router-not-mounted, transient) must let the next intent retry
    // rather than get silently deduped forever.
    seen.delete(prefetchHref);
    while (seen.size >= MAX_WARMED_ROUTES) {
      const oldest = seen.values().next().value;
      if (oldest === undefined) break;
      seen.delete(oldest);
      expiries.delete(oldest);
    }
    seen.add(prefetchHref);
    expiries.set(prefetchHref, expiry);
  } catch {
    // Best-effort — navigation must never depend on prefetch. Leave `seen`
    // untouched so a follow-up hover/touch can try again.
    return;
  }
  if (isMapRoute) {
    warmMapIntentData({
      fetch: (url, init) => fetch(url, init),
      navigator: typeof navigator !== "undefined" ? navigator : undefined,
      paths: warmPathsForMapHref(pathname, { includeOverlays: false }),
      seen: sessionSeen,
    });
  }
}

/**
 * Wave K2 — warm map navigation on intent.
 * Prefetches the Next.js route chunk and the city venue index
 * with bounded route history. Does not prefetch full venue detail.
 */
export function warmMapRoute<T extends string>(
  router: MapRoutePrefetcher,
  href: Route<T> = "/map",
  seen: Set<string> = warmedRoutes,
): void {
  warmNavRoute<T>(router, href, seen);
}

/**
 * Arriving ON the map: warm only the MapLibre canvas module.
 *
 * The shell and PubMap share a map-only canvas loader. Turbopack builds an
 * `import()` for the modules already loaded where it is written. The tab bar
 * can warm the canvas on any route. On a cold visit only the map shell knows
 * which dependencies are already in its bundle.
 *
 * See docs/rules/lib-venues-areas-listings-and-nights.md for the data warming contract.
 */
export function warmMapFirstPaint(load: () => Promise<unknown>): void {
  if (typeof window === "undefined") return;
  scheduleMapCanvasWarmup({
    navigator: typeof navigator !== "undefined" ? navigator : undefined,
    schedule: (callback) => {
      const { mapPreview, mapGround } = document.documentElement.dataset;
      if (mapPreview === "on" && mapGround) {
        // Let the document's opening prices paint before MapLibre adds its CSS and JS.
        window.requestAnimationFrame(() => window.requestAnimationFrame(callback));
      } else {
        callback();
      }
    },
    load,
    state: mapCanvasWarmState,
  });
}

/** Convenience: first-paint warm for a known city id. */
export function warmCityMapFirstPaint(cityId: string, load: () => Promise<unknown>): void {
  void cityId;
  warmMapFirstPaint(load);
}
