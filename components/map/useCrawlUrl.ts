"use client";

import { useCallback, useEffect, useRef } from "react";

import { isClosedLinkedStop, seedCrawlState } from "@/lib/crawlSeed";
import { encodeCrawl, type CrawlUrlState } from "@/lib/crawlUrl";
import { mapSurfaceSearch } from "@/lib/mapSurfaceState";
import { currentSurface } from "@/lib/surfaceStack";
import { readEntriesAboveRoot, readMapSurfaceHistory } from "@/lib/mapSurfaceHistory";
import { PUB_SAVE_PARAM } from "@/lib/pubSaveIntent";
import { PINT_DROP_SIGN_IN_RETURN_PARAM } from "@/lib/pintDropDraft";
import { PINT_DROP_SERVING_PARAMS } from "@/lib/pintDropServing";
import { isDrinkShapeArrival } from "@/lib/mapArrival";
import { CRAWL_URL_OWNER } from "@/lib/mapRouteDoor";
import { deviceAccountOwner, readDeviceAccountSessionRevision } from "@/lib/deviceAccountIdentity";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import { keepTabRoute } from "@/lib/tabRoute";

// (a) seedCrawlState reads the URL once on mount for a lazy useState initializer;
// (b) useCrawlUrlSync writes crawl state back to the URL via history.replaceState,
// debounced ~300ms, so a shared link reproduces the crawl. No router dependency,
// SSR-guarded. Only WRITES to history — never calls setState (react-hooks safe).

export { seedCrawlState };

export const CRAWL_URL_DEBOUNCE_MS = 300;

// Owned Map params that encodeCrawl does not model but must survive a URL sync:
// the Drop-intent flag,
// planner deep link, Map-owner selection, accepted-handoff markers,
// and a base-pub selection's `at=` location hint
// (lib/mapSelectionHistory), and the honest UK place arrival coordinates.
// Without this merge the debounced replaceState would silently drop them the
// moment any crawl state changed. A table ask survives separately only while
// its pub remains selected.
const OWNED_PASSTHROUGH_PARAMS = [
  "to",
  "log",
  PINT_DROP_SIGN_IN_RETURN_PARAM,
  "contribute",
  "plan",
  "sel",
  "accept",
  "src",
  "at",
  "place",
  "area",
  "lat",
  "lng",
  "uk",
  "mapNotice",
] as const;

export function explicitBeerForStops(live: Pick<URLSearchParams, "get"> | null, ids: readonly string[]): boolean {
  if (live?.get("drink") !== "beer" || live.get("mode") !== "build" || live.get("routeDrink") === "other") return false;
  const liveStops = [...new Set((live.get("pubs") ?? "").split(",").map((id) => id.trim()).filter((id) => id && !isClosedLinkedStop(id)))];
  const candidateStops = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
  return !live.get("brand")?.trim() && !live.get("sub")?.trim()
    && live.get("topshelf") !== "1" && live.get("cocktails") !== "1"
    && liveStops.length === candidateStops.length
    && liveStops.every((id, index) => id === candidateStops[index]);
}

export function mergeCrawlUrlSearch(
  encodedSearch: string,
  liveSearch: string,
  preserveCrawlParam = false,
  preserveBeerParam = false,
): string {
  const params = new URLSearchParams(encodedSearch);
  const live = new URLSearchParams(liveSearch);
  for (const key of OWNED_PASSTHROUGH_PARAMS) {
    if (key === "area" && (params.has("q") || params.has("sel"))) continue;
    const value = live.get(key);
    if (value !== null && !params.has(key)) params.set(key, value);
  }
  const venueId = params.get("sel");
  const sameSelection = !!venueId && venueId === live.get("sel");
  if (sameSelection && params.get("drink") === "coffee" && live.get("pairedPint") === venueId) {
    params.set("pairedPint", venueId);
  }
  for (const key of ["table", "meet", "offer", PUB_SAVE_PARAM, ...PINT_DROP_SERVING_PARAMS] as const) {
    const value = live.get(key);
    if (value !== null && sameSelection) params.set(key, value);
  }
  const crawl = live.get("crawl");
  if (preserveCrawlParam && crawl !== null && !params.has("crawl")) {
    params.set("crawl", crawl);
  }
  if (preserveBeerParam && live.get("drink") === "beer" && !params.has("drink") && !params.has("routeDrink")
    && !isDrinkShapeArrival(liveSearch)) {
    params.set("drink", "beer");
  }
  return params.toString();
}

/**
 * The address a clean arrival is allowed to keep, until the reader changes
 * something themselves.
 *
 * A restored session put a previous visit's search back on the map, and the
 * sync then wrote it to the address bar: a typed `/map` became `/map?q=Camden`,
 * and a clean shared link mutated into somebody's stale search. The address the
 * reader typed wins. `encodedAtMount` is what the restored state encodes to, so
 * the first genuine change by the reader releases the hold and the sync resumes.
 */
export type CleanUrlHold = { encodedAtMount: string } | null;

/** May the sync write `encoded` to the address bar yet? */
export function crawlUrlWriteAllowed(
  hold: CleanUrlHold,
  encoded: string,
): boolean {
  return hold === null || encoded !== hold.encodedAtMount;
}

// Every entry this sync writes carries its stamp. A walking-route link opens
// or replaces an entry through the router, which never carries it, so an
// address on a stamped entry is the map's own write, however late the router
// hands it back.

/** Did this map's URL sync write the history entry that holds `historyState`? */
export function ownsCrawlUrlEntry(historyState: unknown): boolean {
  return typeof historyState === "object" && historyState !== null
    && CRAWL_URL_OWNER in historyState && historyState[CRAWL_URL_OWNER] === true;
}

function ownedHistoryState(historyState: unknown): object {
  return {
    ...(typeof historyState === "object" && historyState !== null ? historyState : {}),
    [CRAWL_URL_OWNER]: true,
  };
}

type UrlEntry = { state: unknown; length: number; href: string };

function urlEntry(): UrlEntry {
  return { state: window.history.state, length: window.history.length, href: window.location.href };
}

function entryStillOwnsWrite(entry: UrlEntry): boolean {
  if (entry.length !== window.history.length || entry.href !== window.location.href) return false;
  if (entry.state === window.history.state) return true;
  const depth = readEntriesAboveRoot(entry.state);
  return depth !== null && depth === readEntriesAboveRoot(window.history.state);
}

function surfaceOwnedSearch(search: string): string {
  const stack = readMapSurfaceHistory(window.history.state);
  return stack === null ? search : mapSurfaceSearch(search, currentSurface(stack)?.id ?? "none");
}

function writeCrawlUrl(encoded: string, preserveCrawlParam: boolean, preserveBeerParam: boolean): void {
  const query = surfaceOwnedSearch(mergeCrawlUrlSearch(
    encoded,
    window.location.search,
    preserveCrawlParam,
    preserveBeerParam,
  ));
  const url = query
    ? `${window.location.pathname}?${query}${window.location.hash}`
    : `${window.location.pathname}${window.location.hash}`;
  if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== url) {
    window.history.replaceState(ownedHistoryState(window.history.state), "", url);
  }
}

// Filter and plan keys from encodeCrawl, excluding selection and surface keys.
const CRAWL_CONTEXT_PARAMS = [
  "mode", "style", "max", "drinkMax", "stops", "win", "drops", "low",
  "cocktails", "food", "garden", "q", "drink", "routeDrink", "routeServing", "brand", "sub", "topshelf",
  "zone", "pubs", "band", "alt", "crawl", "area",
] as const;

function writeLandedCrawlContext(encoded: string, preserveCrawlParam: boolean, preserveBeerParam: boolean): void {
  // The landed entry owns selection, intents and place context. Only Map
  // filters changed while a surface was open cross this history boundary.
  const live = new URLSearchParams(window.location.search);
  const selected = new URLSearchParams(mergeCrawlUrlSearch(
    encoded, window.location.search, preserveCrawlParam, preserveBeerParam,
  ));
  for (const key of CRAWL_CONTEXT_PARAMS) {
    const value = selected.get(key);
    if (key === "crawl" && preserveCrawlParam && value === null) continue;
    if (value === null) live.delete(key);
    else live.set(key, value);
  }
  const query = surfaceOwnedSearch(live.toString());
  const url = `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
  if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== url) {
    window.history.replaceState(ownedHistoryState(window.history.state), "", url);
  }
}

/** Keeps the route the reader made, so that Explore on another page can bring it back. A featured crawl is not theirs. */
function useKeepTabRoute(state: CrawlUrlState, crawlPending: boolean): void {
  const last = useRef({ stops: "", session: readDeviceAccountSessionRevision() });
  useEffect(() => {
    if (crawlPending) return;
    const stops = state.crawlId ? "" : state.builtIds.join();
    const session = readDeviceAccountSessionRevision();
    // A map that opens empty takes no route away. After a sign-out, the stops still on it are the departed person's.
    if (stops === last.current.stops && (!stops || session !== last.current.session)) return;
    last.current = { stops, session };
    keepTabRoute(
      safeSessionStorage(),
      deviceAccountOwner(safeLocalStorage()),
      stops ? `${window.location.pathname}?${encodeCrawl({ ...state, selectedVenueId: "", landmarkId: "" })}` : null,
    );
  }, [crawlPending, state]);
}

export function useCrawlUrlSync(
  state: CrawlUrlState,
  /** True when the reader arrived on a clean URL and a saved session was
   *  restored over it. The address then stays clean until they act. */
  holdCleanUrl = false,
  holdSeededCrawlParam = false,
): () => void {
  useKeepTabRoute(state, holdSeededCrawlParam);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hold = useRef<CleanUrlHold | undefined>(undefined);
  const crawlHold = useRef<CleanUrlHold | undefined>(undefined);
  const beerShareHold = useRef<CleanUrlHold | undefined>(undefined);
  const latestWrite = useRef<{
    encoded: string; preserveCrawlParam: boolean; preserveBeerParam: boolean; entry: UrlEntry;
  } | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const encoded = encodeCrawl(state);
    // Keep a shared explicit default only for its original plan context.
    // Selection and hydrated curated identity do not change the drink choice.
    const beerContextParams = new URLSearchParams(encoded);
    for (const key of ["sel", "landmark", "crawl"]) beerContextParams.delete(key);
    const beerContext = beerContextParams.toString();
    if (beerShareHold.current === undefined) {
      const live = new URLSearchParams(window.location.search);
      const candidate = new URLSearchParams(beerContext);
      const isDefaultLane = !candidate.has("drink") && !candidate.has("routeDrink");
      candidate.set("drink", "beer");
      beerShareHold.current = isDefaultLane && explicitBeerForStops(live, state.builtIds)
        && !isDrinkShapeArrival(`?${candidate}`)
        ? { encodedAtMount: beerContext } : null;
    }
    if (beerShareHold.current !== null && beerShareHold.current.encodedAtMount !== beerContext) {
      const original = new URLSearchParams(beerShareHold.current.encodedAtMount);
      const hydrated = new URLSearchParams(beerContext);
      for (const key of ["style", "alt"]) {
        original.delete(key);
        hydrated.delete(key);
      }
      // The pending catalogue lookup may supply its style and display with
      // its first resolved identity. Every other plan choice must still match.
      const resolvedCuratedContext = crawlHold.current != null
        && !holdSeededCrawlParam && Boolean(state.crawlId)
        && !new URLSearchParams(crawlHold.current.encodedAtMount).has("crawl")
        && original.toString() === hydrated.toString();
      beerShareHold.current = resolvedCuratedContext ? { encodedAtMount: beerContext } : null;
    }
    const preserveBeerParam = beerShareHold.current !== null;
    if (hold.current === undefined) {
      hold.current = holdCleanUrl ? { encodedAtMount: encoded } : null;
    }
    if (crawlHold.current === undefined || (holdSeededCrawlParam && crawlHold.current === null)) {
      crawlHold.current = holdSeededCrawlParam ? { encodedAtMount: encoded } : null;
    }
    if (!crawlUrlWriteAllowed(hold.current, encoded)) {
      latestWrite.current = null;
      return;
    }
    hold.current = null;
    const preserveCrawlParam =
      crawlHold.current !== null &&
      crawlHold.current !== undefined &&
      holdSeededCrawlParam;
    if (!holdSeededCrawlParam) crawlHold.current = null;
    const entry = urlEntry();
    latestWrite.current = { encoded, preserveCrawlParam, preserveBeerParam, entry };
    if (timer.current) clearTimeout(timer.current);
    // A walking-route link that lands before this write comes due owns the
    // address: its entry carries no stamp of ours, and the older plan written
    // over it would erase the walk the map is about to adopt.
    timer.current = setTimeout(() => {
      if (!entryStillOwnsWrite(entry)) {
        if (!ownsCrawlUrlEntry(window.history.state) && readMapSurfaceHistory(window.history.state) === null) latestWrite.current = null;
        return;
      }
      writeCrawlUrl(encoded, preserveCrawlParam, preserveBeerParam);
    }, CRAWL_URL_DEBOUNCE_MS);

    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [holdCleanUrl, holdSeededCrawlParam, state]);

  return useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    if (latestWrite.current !== null) {
      const { encoded, preserveCrawlParam, preserveBeerParam, entry } = latestWrite.current;
      if (!entryStillOwnsWrite(entry) && !ownsCrawlUrlEntry(window.history.state)
        && readMapSurfaceHistory(window.history.state) === null) {
        latestWrite.current = null;
        return;
      }
      writeLandedCrawlContext(encoded, preserveCrawlParam, preserveBeerParam);
    }
  }, []);
}
