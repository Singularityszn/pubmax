// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { useVenueRevealPriceView } from "@/components/map/pubmap/useVenueRevealPriceView";
import type { CommunityPrice } from "@/lib/communityPrice";
import type { VenueRevealRequest } from "@/lib/venueReveal";

it("updates a reveal from late prices and lens changes without restarting or interrupting it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const request: VenueRevealRequest = {
    sequence: 7, venueId: "pub", startedAt: 123, form: "full",
    rows: undefined, lane: "beer", interrupted: false,
  };
  const wine: CommunityPrice = { venueId: "pub", drinkCategory: "wine", priceGbp: 7, submittedAt: 1, source: "community" };
  const soft: CommunityPrice = { venueId: "pub", drinkCategory: "soft-drink", priceGbp: 3, submittedAt: 2, source: "community" };
  const rows = [wine, soft];
  const prices = new Map([["pub", rows]]);
  let result: VenueRevealRequest | null = null;
  function Probe({ lens, priceMap = prices, current = request, selectedId = "pub" }: {
    lens: "all" | "food" | "no-alcohol";
    priceMap?: ReadonlyMap<string, readonly CommunityPrice[]>;
    current?: VenueRevealRequest | null;
    selectedId?: string;
  }) {
    result = useVenueRevealPriceView(current, selectedId, priceMap, lens, "wine");
    return null;
  }
  try {
    await act(async () => root.render(createElement(Probe, { lens: "all", priceMap: new Map() })));
    expect(result).toMatchObject({ sequence: 7, rows: undefined, lane: "wine" });
    await act(async () => root.render(createElement(Probe, { lens: "all" })));
    expect(result).toMatchObject({ sequence: 7, startedAt: 123, form: "full", interrupted: false, rows, lane: "wine" });
    const latest = result;
    await act(async () => root.render(createElement(Probe, { lens: "all", priceMap: new Map([...prices, ["another", [wine]]]) })));
    expect(result).toBe(latest);
    await act(async () => root.render(createElement(Probe, { lens: "no-alcohol", current: { ...request, interrupted: true } })));
    expect(result).toMatchObject({ sequence: 7, startedAt: 123, form: "full", interrupted: true, rows: [soft], lane: "alcohol-free" });
    await act(async () => root.render(createElement(Probe, { lens: "food" })));
    expect(result).toMatchObject({ sequence: 7, startedAt: 123, rows: undefined, lane: "beer" });
    await act(async () => root.render(createElement(Probe, { lens: "all", selectedId: "another" })));
    expect(result).toBe(request);
    await act(async () => root.render(createElement(Probe, { lens: "all", current: null })));
    expect(result).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
