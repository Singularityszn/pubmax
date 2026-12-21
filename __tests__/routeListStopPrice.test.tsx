// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import RouteList from "@/components/map/route/RouteList";
import { pinPriceStack } from "@/lib/mapPinPrice";
import { slimVenueToPin } from "@/lib/slimPins";
import type { Venue } from "@/lib/venues";

const hosts: HTMLElement[] = [];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  for (const host of hosts.splice(0)) host.remove();
  vi.unstubAllGlobals();
});

function venue(overrides: Partial<Venue>): Venue {
  return {
    ...slimVenueToPin({ id: "v1", name: "The Test Arms", lat: 51.5, lng: -0.1, cheapestPrice: 6, borough: "Camden" }),
    cheapestPint: "Lager",
    ...overrides,
  };
}

async function stopLine(stop: Venue, latestContributorPrice: number | null): Promise<string> {
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  const root = createRoot(host);
  const { sourcedPrice } = pinPriceStack(stop, { hasPintDrops: latestContributorPrice !== null, latestContributorPrice }, null, null);
  await act(async () => root.render(createElement(RouteList, {
    route: [stop],
    activeVenueId: undefined,
    stopPrices: [sourcedPrice === null ? null : Math.round(sourcedPrice * 100)],
    legSummary: { legs: [], totalKm: 0, totalMinutes: 0, pace: "walk" },
    onTheWayByLeg: new Map(),
    onSelectVenue: () => {},
  })));
  const text = host.querySelector(".routeList p")?.textContent ?? "";
  await act(async () => root.unmount());
  return text;
}

it("prints only the baseline price when no drop has earned the map", async () => {
  expect(await stopLine(venue({}), null)).toBe("£6.00");
});

it("prints a drop priced above the baseline without the baseline drink", async () => {
  expect(await stopLine(venue({ latestContributorPrice: 7.5 }), 7.5)).toBe("£7.50");
});

it("prints only the cheapest drop price even when it names a drink", async () => {
  expect(await stopLine(venue({ cheapestPrice: 4.5, cheapestPint: "Guinness", latestContributorPrice: 4.5 }), 4.5))
    .toBe("£4.50");
});

it("prints a cheapest drop that names no drink as the price alone", async () => {
  expect(await stopLine(venue({ cheapestPrice: 4.5, cheapestPint: "", latestContributorPrice: 4.5 }), 4.5))
    .toBe("£4.50");
});
