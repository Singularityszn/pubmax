// @vitest-environment jsdom
import { act, createElement, isValidElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

// F08 of the public QA pass: the map's Filters sheet rolled the fare-zone
// medians up from the pubs the map had LOADED so far, so a phone read Zone 2
// 5.75, Zone 3 5.65 and "2/10 LOG MORE" for Zone 5 while a desktop and
// /pint-index read the whole index. The map now takes the published roll-up
// (`loadZonePintIndex`, the same read /pint-index makes) as a prop.

const seen = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }));

vi.mock("server-only", () => ({}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/map/fairpint/FairPintMap", () => ({
  default: (props: Record<string, unknown>) => {
    seen.props.push(props);
    return null;
  },
}));
vi.mock("@/components/pintindex/PintIndexMapArrival", () => ({ default: () => null }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import CityMapPage from "@/app/map/[city]/page";
import MapArrivalPage from "@/app/map/arrival/page";
import MapPage from "@/app/map/page";
import PubMaxingShell from "@/components/PubMaxingShell";
import { computeZonePintIndex, MIN_PRICED_VENUES, publishedOrLoadedZoneIndex } from "@/lib/zones";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { boroughBoundsForQuery, type BoroughBounds } from "@/lib/queryBoroughBounds";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

it.each([
  "drink=beer&crawl=london-christmas-walk",
  "cocktails=1&crawl=london-christmas-walk",
  "crawl=london-christmas-walk&drink=beer",
  "crawl=london-christmas-walk&cocktails=1",
])("suppresses the walk preview for drink arrival %s", async (search) => {
  const page = await MapArrivalPage({
    searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(search))),
  });
  const host = document.createElement("div");
  host.innerHTML = renderToString(page);
  expect(host.querySelector('section[aria-label="Walk preview"]')).toBeNull();
});

function shellProps(page: ReactElement): Record<string, unknown> {
  const children = (page.props as { children?: unknown }).children;
  const nodes = Array.isArray(children) ? children : [children];
  const shell = nodes.find(
    (node): node is ReactElement => isValidElement(node) && node.type === PubMaxingShell,
  );
  expect(shell, "the page renders PubMaxingShell").toBeDefined();
  return (shell as ReactElement).props as Record<string, unknown>;
}

it("frames the borough even when the opening cells only match its name on a street elsewhere", async () => {
  const { boroughBounds } = shellProps((await MapPage()) as ReactElement);
  const frame = (query: string) => boroughBoundsForQuery(query, boroughBounds as BoroughBounds[]);
  const greenwich = frame("?q=Greenwich");
  expect(greenwich).not.toBeNull();
  const [, west, south, east, north] = greenwich!;
  expect(west).toBeGreaterThan(-0.1);
  expect(west).toBeLessThan(0);
  expect(east).toBeGreaterThan(0);
  expect(south).toBeLessThan(51.48);
  expect(north).toBeGreaterThan(51.48);
  expect(frame("?q=greenwich&mode=suggest")).toEqual(greenwich);
  expect(frame("?q=Greenwich+Street")).toBeNull();
  expect(frame("?q=Greenwich&sel=venue-other")).toBeNull();
  expect(frame("?q=Greenwich&drink=beer")).toBeNull();
  expect(frame("?q=Greenwich&uk=1")).toBeNull();
  const city = (name: string) => CityMapPage({ params: Promise.resolve({ city: name }) });
  expect(shellProps(await city("london")).boroughBounds).toEqual(boroughBounds);
  expect(shellProps(await city("leeds")).boroughBounds).toBeUndefined();
});

describe("the map's fare-zone medians are the published ones", () => {
  it("/map hands the shell the same roll-up /pint-index prints", async () => {
    const published = await loadZonePintIndex();
    expect(published?.rows.some((row) => row.enough)).toBe(true);

    const props = shellProps((await MapPage()) as ReactElement);
    expect(props.zonePintIndex).toEqual(published);
  });

  it("the per-request arrival twin hands the shell the same roll-up", async () => {
    const published = await loadZonePintIndex();
    const page = await MapArrivalPage({ searchParams: Promise.resolve({ band: "cheap" }) });
    expect(shellProps(page as ReactElement).zonePintIndex).toEqual(published);
  });

  it("/map/london hands the shell the same roll-up as /map", async () => {
    const published = await loadZonePintIndex();
    const page = await CityMapPage({ params: Promise.resolve({ city: "london" }) });
    expect(shellProps(page as ReactElement).zonePintIndex).toEqual(published);
  });

  it("the shell passes it on to the map untouched", async () => {
    const published = await loadZonePintIndex();
    seen.props.length = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(performance.now()));
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    const root = createRoot(document.createElement("div"));
    try {
      await act(async () => {
        root.render(createElement(PubMaxingShell, { cityId: "london", zonePintIndex: published }));
      });
      await act(async () => { await vi.dynamicImportSettled(); });
      expect(seen.props).toHaveLength(1);
      expect(seen.props[0]?.zonePintIndex).toBe(published);
    } finally {
      act(() => root.unmount());
    }
  });

  it("the map prints the published index, and rolls up its loaded venues only without one", () => {
    // Two loaded Zone 2 pubs: far short of a median on their own.
    const loaded = [
      { zone: 2, cheapestPrice: 5.75 },
      { zone: 2, cheapestPrice: 5.65 },
    ];
    const published = computeZonePintIndex(
      Array.from({ length: MIN_PRICED_VENUES }, () => ({ zone: 2, cheapestPrice: 6.1 })),
    );

    expect(publishedOrLoadedZoneIndex(published, loaded)).toBe(published);
    expect(publishedOrLoadedZoneIndex(null, loaded)).toEqual(computeZonePintIndex(loaded));
    expect(publishedOrLoadedZoneIndex(undefined, loaded).rows.find((row) => row.zone === 2)).toEqual(
      expect.objectContaining({ pricedCount: 2, enough: false }),
    );
  });
});
