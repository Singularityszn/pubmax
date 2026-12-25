// @vitest-environment jsdom

import { act, createElement, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CRAWL_URL_DEBOUNCE_MS, useCrawlUrlSync } from "@/components/map/useCrawlUrl";
import { EMPTY_MAP_SURFACE_STATE } from "@/components/map/pubmap/useMapSurfaceNavigation";
import { seedCrawlState } from "@/lib/crawlSeed";
import { curatedCrawlHydrationFromSeed } from "@/lib/mapSeedCrawl";
import { buildMapSeed } from "@/lib/pubMap";
import { shouldOpenPlanningInitially } from "@/lib/mapArrival";
import { type Filters } from "@/lib/venues";

import { mapState, HistoryHarness, openHistorySurface, closeHistorySurfaces } from "./helpers/mapCrawlUrlHarness";

function Harness({
  query,
  pending,
  drinkCategory = "",
  selectedVenueId = "",
  holdCleanUrl = false,
}: {
  query: string;
  pending: boolean;
  drinkCategory?: Filters["drinkCategory"];
  selectedVenueId?: string;
  holdCleanUrl?: boolean;
}) {
  const state = useMemo(
    () => mapState(query, drinkCategory, selectedVenueId),
    [query, drinkCategory, selectedVenueId],
  );
  useCrawlUrlSync(state, holdCleanUrl, pending);
  return null;
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState({}, "", "/map?crawl=victorian-soho");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("curated crawl URL hydration hold", () => {
  it("keeps the sign-in return token while the selected pub syncs", async () => {
    window.history.replaceState({}, "", "/map?log=1&sel=venue-1&pintDropReturn=original-return");
    await act(async () => root.render(createElement(Harness, { query: "", pending: false, selectedVenueId: "venue-1" })));
    act(() => vi.advanceTimersByTime(CRAWL_URL_DEBOUNCE_MS));
    expect(new URLSearchParams(window.location.search).get("pintDropReturn")).toBe("original-return");
  });

  it("keeps crawl identity when map state changes before hydration", async () => {
    await act(async () => {
      root.render(createElement(Harness, { query: "Camden", pending: true }));
    });
    await act(async () => {
      root.render(createElement(Harness, { query: "Brixton", pending: true }));
    });
    act(() => vi.advanceTimersByTime(300));

    expect(window.location.search).toContain("crawl=victorian-soho");
    expect(window.location.search).toContain("q=Brixton");
  });
});

async function traverseHistory(action: () => void) {
  const landed = new Promise<void>((resolve) =>
    window.addEventListener("popstate", () => resolve(), { once: true }),
  );
  await act(async () => {
    action();
    await vi.advanceTimersByTimeAsync(10);
    await landed;
  });
}

describe("crawl identity after Map history traversal", () => {
  it.each(["venue snapshot", "external entry"])("keeps Plan URL ownership after a refreshed %s", async (refresh) => {
    window.history.replaceState({}, "", "/map?mode=build&pubs=pub-a&sel=pub-a");
    await act(async () => root.render(createElement(HistoryHarness, {
      query: "", selectedVenueId: "pub-a", plan: { mode: "build", builtIds: ["pub-a"] },
    })));
    act(() => openHistorySurface({ id: "venue", title: "A pub", state: { ...EMPTY_MAP_SURFACE_STATE, venueId: "pub-a", venueTab: "prices" } }));
    act(() => vi.advanceTimersByTime(CRAWL_URL_DEBOUNCE_MS));
    await act(async () => root.render(createElement(HistoryHarness, {
      query: "", selectedVenueId: "pub-a", plan: { mode: "build", builtIds: ["pub-a", "pub-b"] },
    })));
    act(() => openHistorySurface({ id: "venue", title: "A pub", state: { ...EMPTY_MAP_SURFACE_STATE, venueId: "pub-a", venueTab: "overview" } }));
    if (refresh === "external entry") window.history.replaceState({}, "", window.location.href);
    act(() => vi.advanceTimersByTime(CRAWL_URL_DEBOUNCE_MS));
    expect(seedCrawlState(window.location.search).builtIds).toEqual(refresh === "venue snapshot" ? ["pub-a", "pub-b"] : ["pub-a"]);
  });

  it.each(["back", "home", "forward"] as const)(
    "reloads edited stops after %s before the debounce",
    async (direction) => {
      const arrival = "?crawl=victorian-soho";
      const original = await curatedCrawlHydrationFromSeed(arrival, "london");
      expect(original).not.toBeNull();
      const originalIds = original!.crawl.venueIds;
      const replacement = await curatedCrawlHydrationFromSeed("?crawl=fleet-street-writers", "london");
      expect(replacement).not.toBeNull();
      const edits = [
        { builtIds: [...originalIds].reverse(), crawlId: "" },
        { builtIds: originalIds.slice(1), crawlId: "" },
        { builtIds: [...originalIds, "extra-pub"], crawlId: "" },
        { builtIds: [], crawlId: "" },
        { builtIds: replacement!.crawl.venueIds, crawlId: replacement!.crawl.id },
      ];
      for (const edit of edits) {
        window.history.replaceState({ root: true }, "", `/map${arrival}#route`);
        await act(async () => {
          root.unmount();
          root = createRoot(host);
          root.render(createElement(HistoryHarness, {
            query: "", plan: { mode: "build", builtIds: originalIds, crawlId: original!.crawl.id },
          }));
        });
        act(() => vi.advanceTimersByTime(300));
        act(() => openHistorySurface({ id: "planner", title: "Plan", state: EMPTY_MAP_SURFACE_STATE }));
        if (direction === "home") {
          act(() => openHistorySurface({ id: "filters", title: "Filters", state: EMPTY_MAP_SURFACE_STATE }));
        }
        if (direction === "forward") await traverseHistory(() => window.history.back());
        const historyLength = window.history.length;
        await act(async () => {
          root.render(createElement(HistoryHarness, {
            query: "", plan: { mode: "build", ...edit },
          }));
        });
        await traverseHistory(() => {
          if (direction === "home") closeHistorySurfaces();
          else if (direction === "forward") window.history.forward();
          else window.history.back();
        });

        const reloaded = seedCrawlState(window.location.search);
        const hydration = await curatedCrawlHydrationFromSeed(window.location.search, "london");
        expect(hydration?.crawl.venueIds ?? reloaded.builtIds).toEqual(edit.builtIds);
        expect(reloaded.crawlId).toBe(edit.crawlId);
        expect(reloaded.builtIds).toEqual(edit.builtIds);
        expect(window.history.length).toBe(historyLength);
        expect(window.history.state.root).toBe(true);
        expect(window.location.hash).toBe("#route");
      }
    },
  );
});

describe("issue 2711: the visible surface owns planner URL activation", () => {
  it("keeps a populated plan and its order on the map after Home and reload", async () => {
    const builtIds = ["pub-b", "pub-a"];
    await act(async () => root.render(createElement(HistoryHarness, {
      query: "", crawlStyle: "heritage", plan: { mode: "build", builtIds },
    })));
    act(() => openHistorySurface({ id: "planner", title: "Plan", state: EMPTY_MAP_SURFACE_STATE }));
    await traverseHistory(() => closeHistorySurfaces());
    const seed = buildMapSeed(window.location.search);
    expect(seed.builtIds).toEqual(builtIds);
    expect(shouldOpenPlanningInitially(seed.mode, window.location.search)).toBe(false);
    expect(new URLSearchParams(window.location.search).has("plan")).toBe(false);
  });
});
