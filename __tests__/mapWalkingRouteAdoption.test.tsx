// @vitest-environment jsdom

import { act, createElement, useCallback, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useActiveCuratedCrawl, useMapPlanCoordinator, useMapPlanPresentation } from "@/components/map/pubmap/useMapPlanCoordinator";
import { CRAWL_URL_DEBOUNCE_MS, useCrawlUrlSync } from "@/components/map/useCrawlUrl";
import { stampMapSurfaceHistory } from "@/lib/mapSurfaceHistory";
import { buildMapSeed } from "@/lib/pubMap";
import { initialFilters, type Venue } from "@/lib/venues";
import { curatedCrawls, type CuratedCrawl } from "@/lib/curatedCrawls";
import * as cityCatalog from "@/lib/cityStoryCatalog.async";
import type { CuratedCrawlHydration } from "@/lib/mapSeedCrawl";
import { useCuratedCrawlHydration } from "@/components/map/pubmap/useCuratedCrawlHydration";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Plan = ReturnType<typeof useMapPlanCoordinator>;

// A map seeded once from its arrival address, then handed every later router
// search the way PubMap is while it stays mounted across client navigation.
function usePlan(arrival: string, search: string): Plan {
  const [seed] = useState(() => buildMapSeed(arrival));
  return useMapPlanCoordinator(
    {
      mode: seed.mode,
      builtIds: seed.builtIds,
      routeMapped: seed.routeMapped,
      nightArea: null,
      planningOpen: false,
      crawlId: seed.crawlId,
    },
    search,
  );
}

// The walk as the reader sees it, with the stop edits they can make.
function planView(plan: Plan, ...extra: ReactNode[]) {
  return createElement(
    "div",
    null,
    createElement(
      "output",
      null,
      [plan.mode, plan.routeMapped ? "mapped" : "hidden", plan.builtIds.join(",")].filter(Boolean).join(" "),
    ),
    createElement("button", { type: "button", onClick: () => plan.setRouteMapped(false) }, "Hide route"),
    createElement("button", {
      type: "button",
      onClick: () => {
        plan.setBuiltIds((ids) => [...ids].reverse());
        plan.setRouteMapped(true);
      },
    }, "Reverse route"),
    createElement("button", {
      type: "button",
      onClick: () => {
        plan.setBuiltIds((ids) => ids.slice(0, -1));
        plan.setRouteMapped(true);
      },
    }, "Remove last stop"),
    createElement("button", { type: "button", onClick: plan.releasePlannerMode }, "Close plan"),
    createElement("button", {
      type: "button",
      onClick: () => {
        plan.setMode("build");
        plan.setBuiltIds(["pub-a", "pub-b"]);
        plan.mapRoute();
        plan.releasePlannerMode();
      },
    }, "Load route and show first pub"),
    ...extra,
  );
}

function WalkingRoute({ arrival, search }: { arrival: string; search: string }) {
  return planView(usePlan(arrival, search));
}

// The same map with its own URL sync writing the plan back to the address.
function WrittenWalk({ arrival, search }: { arrival: string; search: string }) {
  const plan = usePlan(arrival, search);
  useCrawlUrlSync(useMemo(
    () => ({ mode: plan.mode, filters: initialFilters, builtIds: plan.builtIds, selectedVenueId: "" }),
    [plan.mode, plan.builtIds],
  ));
  return planView(plan);
}

// The same map holding a pub the reader opened, through its own `?sel=` owner.

// The map's one history owner, with the pub drawer the reader has open.

// The same map with its curated crawl copy, recording each walk and crawl pair
// a reader could see painted.

function HydratedWalk({ arrival, search }: { arrival: string; search: string }) {
  const [seed] = useState(() => buildMapSeed(arrival));
  const plan = usePlan(arrival, search);
  const [activeCrawl, setActiveCrawl] = useActiveCuratedCrawl<CuratedCrawl>(null, plan.walkRequest);
  const [filters, setFilters] = useState(seed.filters);
  const [altStyle, setAltStyle] = useState(seed.altStyle);
  const { setMode, setBuiltIds, setRouteMapped } = plan;
  const applyHydration = useCallback((hydration: CuratedCrawlHydration) => {
    setMode("build");
    setBuiltIds(hydration.crawl.venueIds);
    setRouteMapped(true);
    setFilters(hydration.filters);
    setAltStyle(hydration.altStyle);
    setActiveCrawl(hydration.crawl);
  }, [setMode, setBuiltIds, setRouteMapped, setActiveCrawl]);
  const pending = useCuratedCrawlHydration({
    arrivalSearch: arrival, cityId: "london", seed, walkRequest: plan.walkRequest,
    snapshot: { mode: plan.mode, builtIds: plan.builtIds, routeMapped: plan.routeMapped, activeCrawl, filters, altStyle },
    onHydrate: applyHydration,
  });
  useCrawlUrlSync(useMemo(() => ({
    mode: plan.mode, builtIds: plan.builtIds, filters, selectedVenueId: "", crawlId: activeCrawl?.id,
  }), [plan.mode, plan.builtIds, filters, activeCrawl]), false, pending);
  const presentation = useMapPlanPresentation({
    mode: plan.mode, builtIds: plan.builtIds, routeMapped: plan.routeMapped, activeCrawl,
    suggestedRoute: [], activePlanRoute: [],
    venueById: new Map(plan.builtIds.map((id) => [id, { id } as Venue])),
  });
  return planView(plan, createElement("aside", null, JSON.stringify(presentation.routeForMap.map((stop) => stop.id))));
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

const christmasSearch = "mode=build&crawl=london-christmas-walk&style=balanced";
const christmasStopIds = Array.from({ length: 13 }, (_, index) => `christmas-${index + 1}`);

async function arriveHydrated(search: string, arrival = "") {
  window.history.pushState(null, "", search ? `/map?${search}` : "/map");
  await render(createElement(HydratedWalk, { arrival, search }));
  await act(async () => { await vi.dynamicImportSettled(); });
}

it("hydrates the thirteen-stop Christmas walk on its initial arrival", async () => {
  await arriveHydrated(christmasSearch, christmasSearch);
  expect(JSON.parse(drawer()!)).toEqual(christmasStopIds);
});

it.each(["new link", "new curated link", "hide route"])("rejects a delayed Christmas catalogue after %s", async (action) => {
  await arriveHydrated("");
  const requested = Promise.withResolvers<void>();
  const response = Promise.withResolvers<CuratedCrawl[]>();
  vi.spyOn(cityCatalog, "curatedCrawlsForCityAsync").mockImplementationOnce(() => {
    requested.resolve();
    return response.promise;
  });
  await arriveHydrated(christmasSearch);
  await requested.promise;
  if (action === "new link") await arriveHydrated("mode=build&pubs=pub-b,pub-a");
  else if (action === "new curated link") await arriveHydrated("mode=build&crawl=victorian-soho");
  else press("Hide route");
  await act(async () => { response.resolve(curatedCrawls); });
  const expected = action === "new curated link"
    ? ["venue-1ufn31x", "venue-1t8siin", "venue-xiesdn", "venue-phqazo", "venue-15i2wst"]
    : action === "new link" ? ["pub-b", "pub-a"] : [];
  expect(JSON.parse(drawer()!)).toEqual(expected);
});

// Each router search settles through act, microtasks included: the map decides
// on a link only after the commit that landed the link's history entry.
async function render(element: ReactElement) {
  await act(async () => root.render(element));
}

it("normalises legacy stops when a walking route is restored", async () => {
  const search = "mode=build&pubs=venue-aihlwx,venue-7qifhm,pub-b";
  window.history.replaceState(undefined, "", `/map?${search}`);
  await render(createElement(WalkingRoute, { arrival: search, search }));
  expect(host.querySelector("output")?.textContent).toBe("build mapped venue-7qifhm,pub-b");
});

// The router lands a search's entry before it hands the search to the map.
function arrive(search: string, arrival = "") {
  window.history.pushState(null, "", search ? `/map?${search}` : "/map");
  return render(createElement(WalkingRoute, { arrival, search }));
}

function own(search: string, arrival = "") {
  window.history.replaceState(stampMapSurfaceHistory(window.history.state, [], ""), "", `/map?${search}`);
  return render(createElement(WalkingRoute, { arrival, search }));
}

function write(search: string, arrival: string) {
  return render(createElement(WrittenWalk, { arrival, search }));
}

function shown() {
  return host.querySelector("output")?.textContent;
}

function drawer() {
  return host.querySelector("aside")?.textContent ?? null;
}

function addressParam(name: string) {
  return new URLSearchParams(window.location.search).get(name);
}

function press(name: string) {
  const button = Array.from(host.querySelectorAll("button")).find((candidate) => candidate.textContent === name);
  if (!button) throw new Error(`No ${name} button`);
  act(() => button.click());
}

function letUrlSyncWrite() {
  act(() => {
    vi.advanceTimersByTime(CRAWL_URL_DEBOUNCE_MS);
  });
}

it("adopts each distinct walking-route link in its order on a map that stays mounted", async () => {
  await arrive("");
  expect(shown()).toBe("suggest hidden");
  await arrive("mode=build&pubs=pub-c,pub-a,pub-b");
  expect(shown()).toBe("build mapped pub-c,pub-a,pub-b");
  await arrive("mode=build&pubs=pub-f,pub-d,pub-e");
  expect(shown()).toBe("build mapped pub-f,pub-d,pub-e");
});

it("keeps the reader's reversed and shortened stops when the URL sync echoes them", async () => {
  await arrive("");
  await arrive("mode=build&pubs=pub-a,pub-b,pub-c");
  press("Reverse route");
  expect(shown()).toBe("build mapped pub-c,pub-b,pub-a");
  await own("mode=build&pubs=pub-c,pub-b,pub-a");
  expect(shown()).toBe("build mapped pub-c,pub-b,pub-a");
  press("Remove last stop");
  await own("mode=build&pubs=pub-c,pub-b");
  expect(shown()).toBe("build mapped pub-c,pub-b");
  press("Hide route");
  await own("mode=build&pubs=pub-c,pub-b&sel=pub-c");
  expect(shown()).toBe("build hidden pub-c,pub-b");
});

it("keeps the reader's newest stops when an older write of its own comes back late", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const link = "mode=build&pubs=pub-a,pub-b,pub-c";
  window.history.replaceState(null, "", `/map?${link}`);
  await write(link, link);
  expect(shown()).toBe("build mapped pub-a,pub-b,pub-c");
  press("Reverse route");
  letUrlSyncWrite();
  const reversed = window.location.search;
  expect(addressParam("pubs")).toBe("pub-c,pub-b,pub-a");
  press("Remove last stop");
  press("Hide route");
  expect(shown()).toBe("build hidden pub-c,pub-b");
  await write(reversed, link);
  expect(shown()).toBe("build hidden pub-c,pub-b");
  letUrlSyncWrite();
  expect(addressParam("pubs")).toBe("pub-c,pub-b");
  await write(window.location.search, link);
  await write(reversed, link);
  expect(shown()).toBe("build hidden pub-c,pub-b");
});

it("keeps the populated mapped route when the planner closes", async () => {
  const arrival = "mode=build&pubs=pub-a,pub-b";
  await arrive(arrival, arrival);
  press("Close plan");
  expect(shown()).toBe("build mapped pub-a,pub-b");
});
