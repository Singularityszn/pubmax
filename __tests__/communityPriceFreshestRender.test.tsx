// @vitest-environment jsdom

import { act, createElement, useLayoutEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useCommunityPrices } from "@/components/map/useCommunityPrices";
import type { CommunityPrice } from "@/lib/communityPrice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The freshest-pint map rides into every pin. It must keep its identity across
// a pub's first, empty price read, and holding the previous answer must never
// cost the host a second run of its render: the map's host is a 7k-line
// component, and a state write during render ran it twice on every read
// (map-selection-inp).

type CommunityPrices = ReturnType<typeof useCommunityPrices>;

let root: Root;
// Called once per run of the host's render, with what the hook answered.
const onRender = vi.fn<(state: CommunityPrices) => void>();
const latest = (): CommunityPrices => onRender.mock.calls.at(-1)![0];

function Probe() {
  onRender(useCommunityPrices());
  return null;
}

beforeEach(async () => {
  onRender.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    JSON.stringify({ prices: [], signals: [] }),
    { status: 200, headers: { "content-type": "application/json" } },
  )));
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("keeps the freshest-pint map, and one host run per commit, when a pub's first read is empty", async () => {
  const freshestBefore = latest().freshestByVenueId;
  const byVenueBefore = latest().byVenueId;
  const rendersBefore = onRender.mock.calls.length;

  await act(async () => latest().loadVenue("venue-empty"));
  await act(async () => { await Promise.resolve(); });

  // The read did land: the raw per-venue store changed.
  expect(latest().byVenueId).not.toBe(byVenueBefore);
  expect(latest().venuePriceStatus.get("venue-empty")).toBe("ready");
  // Nothing a pin carries changed, so neither did the map the pins key on.
  expect(latest().freshestByVenueId).toBe(freshestBefore);
  // Two commits - the read starting ("loading") and landing ("ready") - and
  // one run of the host per commit. Holding the answer in state ran the host
  // a second time on the landing: three runs for this read.
  expect(onRender.mock.calls.length - rendersBefore).toBe(2);
});

const winePrice: CommunityPrice = { venueId: "venue-empty", drinkCategory: "wine", priceGbp: 7,
  submittedAt: Date.parse("2026-11-01"), source: "community", corroborations: 1 };

function CityPriceProbe() {
  const prices = useCommunityPrices("london");
  onRender(prices);
  // A changed price map makes the canvas publish its viewport back to the host.
  // Bound that feedback here so a regression fails instead of hanging the suite.
  const [, publish] = useState(0);
  const updates = useRef(0);
  useLayoutEffect(() => {
    if (prices.byVenueId.size && updates.current < 2) publish(++updates.current);
  }, [prices.byVenueId]);
  return null;
}

async function readCityAndVenue(first: string, cityPrices: CommunityPrice[], venuePrices: CommunityPrice[]) {
  const city = Promise.withResolvers<Response>();
  const venue = Promise.withResolvers<Response>();
  vi.mocked(fetch).mockImplementation((url) =>
    String(url).includes("drinkCategory=beer&city=london") ? city.promise : venue.promise,
  );
  await act(async () => root.render(createElement(CityPriceProbe)));
  await act(async () => {
    window.dispatchEvent(new Event("pubmax:pins-visible"));
    latest().loadVenue("venue-empty");
  });
  expect(fetch).toHaveBeenCalledWith("/api/price-submit?drinkCategory=beer&city=london");
  // Both requests finish before the next paint, so React can replay the venue read.
  await act(async () => {
    for (const read of first === "city" ? [city, venue] : [venue, city]) {
      read.resolve(Response.json({ prices: read === city ? cityPrices : venuePrices, signals: [] }));
      await read.promise;
    }
  });
  expect(latest().venuePriceStatus.get("venue-empty")).toBe("ready");
}

it.each(["city", "venue"])("publishes an empty pub read only once when the %s reply arrives first", async (first) => {
  await readCityAndVenue(first, [], []);
  const published = onRender.mock.calls.map(([state]) => state.byVenueId).filter((rows) => rows.has("venue-empty"));
  expect(new Set(published).size).toBe(1);
});

it.each(["city", "venue"])("keeps the newest pint and other drinks when the %s reply arrives first", async (first) => {
  const pint: CommunityPrice = { ...winePrice, drinkCategory: "beer", priceGbp: 5 };
  const older = { ...pint, priceGbp: 6, submittedAt: pint.submittedAt - 1 };
  const cityOnly = { ...pint, venueId: "venue-city" };
  await readCityAndVenue(first, [pint, cityOnly], [older, winePrice]);
  const interim = onRender.mock.calls.map(([state]) => state.byVenueId)
    .filter((rows) => rows.has("venue-empty") && !rows.has("venue-city"));
  expect(new Set(interim).size).toBeLessThanOrEqual(1);
  expect(latest().byVenueId.get("venue-city")).toMatchObject([cityOnly]);
  expect(latest().freshestByVenueId.get("venue-empty")).toMatchObject(pint);
  expect(latest().byVenueId.get("venue-empty")).toEqual(expect.arrayContaining([
    expect.objectContaining(pint), expect.objectContaining(winePrice),
  ]));
});

it("keeps a degraded empty index retryable and records an empty partial answer", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ prices: [], degraded: true }))
    .mockResolvedValueOnce(Response.json({ prices: [], truncated: true }));
  await act(async () => latest().loadDrinkCategoryIndex("wine"));
  expect(latest().drinkCategoryIndexStatus.get("wine")).toBe("degraded");
  await act(async () => latest().loadDrinkCategoryIndex("wine"));
  expect(latest().drinkCategoryIndexStatus.get("wine")).toBe("partial");
});
