// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNowHref } from "@/lib/useNowHref";
import { useTonightDestinationIntent } from "@/app/tonight/useTonightDestinationIntent";
import { clearMapChosenArea, writeMapChosenArea } from "@/lib/mapChosenArea";
import { writeDestinationIntent } from "@/lib/destinationIntent";
import { rankTonightPicks, tonightDistanceLine } from "@/lib/tonightDestination";

vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname }));

it("keeps destination picks within the same city and formats distances", () => {
  const listing = { id: "listing", placeName: "Pub", kind: "music" as const, title: "Music", source: { label: "Pub", url: "https://example.test" }, observedAt: "2026-12-10T12:00:00Z", confidence: "listed" as const };
  const picks = [
    { key: "london", at: "2026-12-10T19:00:00Z", mate: false, listing: { ...listing, venueId: "venue-london" } },
    { key: "manchester", at: "2026-12-10T19:00:00Z", mate: false, listing: { ...listing, venueId: "venue-mcr-123" } },
  ];
  const venues = [{ id: "venue-london", lat: 51.5149, lng: -0.133461 }, { id: "venue-mcr-123", lat: 53.48, lng: -2.24 }];
  expect(rankTonightPicks(picks, [-2.24, 53.48], venues, "manchester").map((pick) => pick.key)).toEqual(["manchester"]);
  const noVenue = { key: "no-venue", at: "2026-12-10T19:00:00Z", mate: false, listing: { ...listing, lat: 51.52, lng: -0.13 } };
  const result = rankTonightPicks([noVenue], [-0.14, 51.52], [], "london");
  expect(result.map((pick) => pick.key)).toEqual(["no-venue"]);
  expect(result[0]?.distanceKm).toEqual(expect.any(Number));
  const unlocated = { key: "unlocated", at: noVenue.at, mate: false, listing };
  const national = { key: "national", at: noVenue.at, mate: false, listing: { ...listing, venueId: "venue-uk-n123" } };
  expect(rankTonightPicks([unlocated, national], [-0.14, 51.52], [], "london").map((pick) => pick.key)).toEqual(["national", "unlocated"]);
  expect(rankTonightPicks([noVenue], [-2.24, 53.48], [], "manchester")).toEqual([]);
  expect(tonightDistanceLine(9.99)).toBe("10 km from destination, straight-line");
  expect(tonightDistanceLine(9.8)).toBe("9.8 km from destination, straight-line");
  expect(tonightDistanceLine(261)).toBe("261 km from destination, straight-line");
});

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => vi.unstubAllGlobals());

it.each(["/map", "/map/"])("uses the London map city for a %s Vibes handoff", (pathname) => {
  window.history.replaceState(null, "", pathname);
  writeMapChosenArea({ cityId: "durham", kind: "city", slug: "durham", label: "Durham" }, localStorage);
  let href = "";
  function Reader() { href = useNowHref(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(href).toBe("/tonight?city=london");

  window.history.replaceState(null, "", "/tonight?city=london");
  let tonightDestination: ReturnType<typeof useTonightDestinationIntent> = null;
  function TonightReader() { tonightDestination = useTonightDestinationIntent(); return null; }
  const tonightRoot = createRoot(document.createElement("div"));
  act(() => tonightRoot.render(createElement(TonightReader)));
  expect(tonightDestination).toBe("london");
  act(() => tonightRoot.unmount());

  window.history.replaceState(null, "", pathname);
  act(() => writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "clapham", label: "Clapham", center: [-0.138, 51.461] }, localStorage));
  expect(href).toBe("/tonight?to=clapham");
  act(() => root.unmount());
  clearMapChosenArea();
  window.history.replaceState(null, "", "/");
});

it("keeps a saved London destination intent on the plain map handoff", () => {
  window.history.replaceState(null, "", "/map");
  clearMapChosenArea();
  writeDestinationIntent({ kind: "area", slug: "clapham", name: "Clapham", center: [-0.138, 51.461] }, localStorage);
  let href = "";
  function Reader() { href = useNowHref(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(href).toBe("/tonight?to=clapham");
  act(() => root.unmount());
  writeDestinationIntent(null, localStorage);
  clearMapChosenArea();
  window.history.replaceState(null, "", "/");
});

it("drops a remembered area when the device account changes", () => {
  window.history.replaceState(null, "", "/tonight");
  writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "clapham", label: "Clapham", center: [-0.138, 51.461] }, localStorage);
  let current: ReturnType<typeof useTonightDestinationIntent> = null;
  function Reader() { current = useTonightDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toMatchObject({ slug: "clapham" });
  act(() => {
    localStorage.removeItem("pubmax:map-chosen-area:v1");
    localStorage.removeItem("pubmax:destination-intent:v1");
    window.dispatchEvent(new Event("pubmax:device-identity-changed"));
  });
  expect(current).toBeNull();
  act(() => root.unmount());
  window.history.replaceState(null, "", "/");
});

it("takes only the named map place into Vibes, ahead of an older area", () => {
  window.history.replaceState(null, "", "/map?place=Dublin&lat=53.3443&lng=-6.2637&sel=venue-ie-n1300613610");
  writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "clapham", label: "Clapham", center: [-0.138, 51.461] }, localStorage);
  const root = createRoot(document.createElement("div"));
  let href = "";
  function Reader() { href = useNowHref(); return null; }
  try {
    act(() => root.render(createElement(Reader)));
    expect(href).toBe("/tonight?place=Dublin&lat=53.3443&lng=-6.2637");
  } finally {
    act(() => root.unmount());
    clearMapChosenArea();
  }
});
