// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { londonDayKey } from "@/lib/londonHour";
import type { VenueSignal } from "@/lib/venueSignal";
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
  ["a listed pint in Dublin", { lat: 53.3455, lng: -6.2641 }, "euro"],
  ["the local pub in Inverness", { lat: 57.4778, lng: -4.2247 }, "priced"],
  ["the local pub in Addlestone, inside the London box and far from its pubs", { lat: 51.3727, lng: -0.4929 }, "priced"],
  ["a pub with no listed price in the western Highlands", { lat: 57.6, lng: -5.3 }, "unpriced"],
  ["no pub in Douglas", { lat: 54.1523, lng: -4.4861 }, "none"],
])("names %s, says what the map has there, and tries a failed read again", async (_, near, held) => {
  const localPub: UkBasePub = { ...(held === "euro" ? { id: "venue-ie-n1", currency: "EUR" } : { id: "venue-uk-n1" }), name: "Local Pub", address: "High Street", curatedVenueId: "", kind: "pub", ...(held === "priced" || held === "euro" ? { listedPint: [500, londonDayKey(Date.now())] } : {}), ...near };
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/map");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  pubs.mockReset().mockResolvedValueOnce(null).mockResolvedValue(held === "none" ? [{ ...localPub, lng: localPub.lng + 0.14 }] : [localPub]);
  const props = {
    cityId: "london", livePubs: [], signals: new Map(), zoneIndex: null, lensPrices: null, favoriteBeer: undefined, spoonsValue: false,
    filters: { matching: [], loaded: new Map(), experienceLens: "all", noAlcoholPrices: new Map(), priceBand: null, needsLoadedFacts: false, openNow: false, maxPrice: null, savedIds: null, pubsShown: true, read: null },
    near, locating: false, onLocate: vi.fn(), pubsLoadedWithin: () => true, onListed: vi.fn(), onClearFilters: vi.fn(), onSelectVenue: vi.fn(), onRestoreBasePub: vi.fn(), drinkPick: "beer",
  } satisfies ComponentProps<typeof MapNearMe>;
  const shows = (words: string) => vi.waitFor(async () => { await act(async () => {}); expect(host.textContent).toContain(words); });
  await act(async () => root.render(createElement(MapNearMe, props)));
  await shows("Try again");
  expect(host.textContent).not.toContain("London Pub");
  expect(props.onListed).not.toHaveBeenCalled();
  const retry = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.trim() === "Try again");
  await act(async () => retry?.click());
  await shows({ euro: "€5.00", priced: "£5.00", unpriced: "We have pubs near you, but none lists a pint price yet", none: "We have no pubs near you on the map yet" }[held] ?? "");
  expect(host.textContent).not.toMatch(/cover this area/);
  // The map's Near me button counts the pubs that the sheet names.
  expect(new Set(props.onListed.mock.lastCall?.[0])).toEqual(new Set(held === "none" ? [] : [localPub.id]));
  if (held === "euro") {
    expect(host.querySelector(".nmnList")?.textContent).toContain("€5.00");
    expect(host.textContent).not.toContain("£");
  }
  if (held === "priced") {
    expect(host.querySelector(".nmnList")?.textContent).toMatch(/Local Pub.*£5\.00/);
    expect(host.textContent).not.toMatch(/We have (no )?pubs near you/);
    const signal = { latestContributorPrice: 4.25, latestContributorAt: Date.now(), communityCorroborated: true } as VenueSignal;
    await act(async () => root.render(createElement(MapNearMe, { ...props, signals: new Map([[localPub.id, signal]]) })));
    await shows("£4.25");
    expect(host.querySelector(".nmnList")?.textContent).not.toContain("£5.00");
  }
  expect(host.textContent).not.toContain("London Pub");
  act(() => root.unmount());
});
