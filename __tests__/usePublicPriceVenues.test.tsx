/** @vitest-environment jsdom */

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePublicPriceVenues } from "@/components/map/pubmap/usePublicPriceVenues";
import { venueBundlePrices } from "@/lib/venuePriceLane";
import type { Venue } from "@/lib/venues";

// The map decides an estimate from what it already holds. It asks the server
// nothing per pub, so an estimate never waits for, or vanishes with, a read.

type Drops = Parameters<typeof usePublicPriceVenues>[1];

let root: Root;
const onVenues = vi.fn<(venues: Venue[]) => void>();
const latestVenue = () => onVenues.mock.calls.at(-1)![0][0]!;
const noDrops: Drops = new Map();

function MapPrices({ venues, drops }: { venues: Venue[]; drops: Drops }) {
  onVenues(usePublicPriceVenues(venues, drops, [], "london"));
  return null;
}

async function show(venues: Venue[], drops: Drops = noDrops) {
  await act(async () => root.render(createElement(MapPrices, { venues, drops })));
}

const estimated = [{
  id: "venue-0", name: "Pub 0", zone: 1, cheapestPrice: null, hasRecordedPrice: false, prices: [],
  bundlePrices: { estimate: { priceGbp: 6, computedAt: "2026-11-19", basis: "regional_baseline:camden", sampleSize: 8 } },
} as unknown as Venue];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("fetch", vi.fn());
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("shows an estimate at once and asks the server nothing", async () => {
  await show(estimated);
  expect(venueBundlePrices(latestVenue()).estimate?.priceGbp).toBe(6);
  expect(fetch).not.toHaveBeenCalled();
});
