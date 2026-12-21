// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import MapNearMe from "@/components/nearme/MapNearMe";
import type { UkBasePub } from "@/lib/ukBasePubs";

const pubs = vi.hoisted(() => vi.fn<() => Promise<UkBasePub[] | null>>());
vi.mock("next/navigation", () => ({ usePathname: () => "/map", useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/useCheapestPintPack", () => ({ readCheapestPintPack: async () => ({
  cityId: "london", cityName: "London", noPrices: false,
  rows: [{ id: "london-pub", name: "London Pub", area: "Barnet", priceGbp: 2, on: "2026-12-01", at: [51.65, -0.2] }],
}) }));
vi.mock("@/lib/ukBasePubsNear", async (original) => ({ ...await original<object>(), readBasePubsNear: pubs }));

it.each([
  ["Inverness", { lat: 57.4778, lng: -4.2247 }],
  ["Addlestone, inside the London box and far from its pubs", { lat: 51.3727, lng: -0.4929 }],
])("names the local pubs in %s, says that we do not cover the place, and tries a failed read again", async (_, near) => {
  const localPub: UkBasePub = { id: "venue-uk-n1", name: "Local Pub", address: "High Street", curatedVenueId: "", kind: "pub", listedPint: [500, "2026-12-01"], ...near };
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/map");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  pubs.mockReset().mockResolvedValueOnce(null).mockResolvedValue([localPub]);
  const props = {
    cityId: "london", livePubs: [], signals: new Map(), zoneIndex: null, lensPrices: null, favoriteBeer: undefined, spoonsValue: false,
    filters: { matching: [], loaded: new Map(), experienceLens: "all", noAlcoholPrices: new Map(), priceBand: null, needsLoadedFacts: false, openNow: false, maxPrice: Infinity, savedIds: null, pubsShown: true, read: null },
    near, locating: false, onLocate: vi.fn(), pubsLoadedWithin: () => true, onListed: vi.fn(), onClearFilters: vi.fn(), onSelectVenue: vi.fn(), onRestoreBasePub: vi.fn(),
  } satisfies ComponentProps<typeof MapNearMe>;
  const shows = (words: string) => vi.waitFor(async () => { await act(async () => {}); expect(host.textContent).toContain(words); });
  await act(async () => root.render(createElement(MapNearMe, props)));
  await shows("Try again");
  expect(host.textContent).not.toContain("London Pub");
  const retry = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Try again");
  await act(async () => retry?.click());
  await shows("We don’t cover this area yet.");
  expect(host.querySelector(".nmnList")?.textContent).toMatch(/Local Pub.*£5\.00/);
  expect(host.textContent).not.toContain("London Pub");
  act(() => root.unmount());
});
