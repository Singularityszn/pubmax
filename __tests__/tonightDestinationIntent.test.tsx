// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNowHref } from "@/lib/useNowHref";
import { useTonightDestinationIntent } from "@/app/tonight/useTonightDestinationIntent";
import TonightDestinationPicker from "@/app/tonight/TonightDestinationPicker";
import { useDestinationIntent } from "@/components/map/useDestinationIntent";
import { clearMapChosenArea, readMapChosenArea, writeMapChosenArea } from "@/lib/mapChosenArea";
import { writeDestinationIntent } from "@/lib/destinationIntent";
import { rankTonightPicks, tonightDistanceLine } from "@/lib/tonightDestination";

vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname }));

it("puts an upcoming event before an earlier event that is still listed", () => {
  const row = { id: "event", placeName: "Arena", kind: "event" as const, title: "Show", source: { label: "Ticketmaster", url: "https://example.test" }, observedAt: "2026-12-12T12:00:00Z", confidence: "listed" as const };
  const picks = [
    { key: "started", at: "2026-12-12T17:00:00Z", mate: false, listing: { ...row, startsAt: "2026-12-12T17:00:00Z" } },
    { key: "upcoming", at: "2026-12-12T18:00:00Z", mate: false, listing: { ...row, startsAt: "2026-12-12T18:00:00Z" } },
  ];
  expect(rankTonightPicks(picks, null, [], null, Date.parse("2026-12-12T17:05:00Z")).map((pick) => pick.key)).toEqual(["upcoming", "started"]);
});

it.each([
  ["2026-12-12T16:41:00Z", "2026-12-12T14:00:00Z", "2026-12-12T18:00:00Z"],
  ["2026-12-12T23:55:00Z", "2026-12-12T23:30:00Z", "2026-12-13T00:30:00Z"],
  ["2026-12-13T00:05:00Z", "2026-12-12T23:30:00Z", "2026-12-13T00:30:00Z"],
  ["2026-10-25T01:10:00Z", "2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z"],
])("keeps future events first at %s", (now, started, future) => {
  const row = { id: "event", placeName: "Arena", kind: "event" as const, title: "Show", source: { label: "Ticketmaster", url: "https://example.test" }, observedAt: now, confidence: "listed" as const };
  const picks = [started, future].map((at) => ({ key: at, at, mate: false, listing: { ...row, startsAt: at } }));
  expect(rankTonightPicks(picks, null, [], null, Date.parse(now)).map((pick) => pick.key)).toEqual([future, started]);
});

it("keeps an event that is on now tonight ahead of later days", () => {
  const row = { id: "event", placeName: "Arena", kind: "event" as const, title: "Show", source: { label: "Ticketmaster", url: "https://example.test" }, observedAt: "2026-12-12T12:00:00Z", confidence: "listed" as const };
  const [run, started, upcoming, tomorrow] = ["2026-12-10T19:00:00Z", "2026-12-12T19:00:00Z", "2026-12-12T22:00:00Z", "2026-12-13T19:00:00Z"];
  const picks = [tomorrow, started, run, upcoming].map((at) => ({ key: at, at, mate: false, listing: { ...row, startsAt: at } }));
  expect(rankTonightPicks(picks, null, [], null, Date.parse("2026-12-12T21:00:00Z")).map((pick) => pick.key)).toEqual([upcoming, run, started, tomorrow]);
});

it("orders calendar days before mates and distance within each day", () => {
  const listing = { id: "listing", placeName: "The pub", kind: "music" as const, title: "Music", source: { label: "The pub", url: "https://example.test" }, observedAt: "2026-12-10T12:00:00Z", confidence: "listed" as const };
  const picks = [
    { key: "tomorrow-mate", at: "2026-12-11T19:00:00Z", mate: true },
    { key: "tonight-far", at: "2026-12-10T19:00:00Z", mate: false, listing: { ...listing, venueId: "far" } },
    { key: "tonight-near", at: "2026-12-10T20:00:00Z", mate: false, listing: { ...listing, venueId: "near" } },
  ];
  const venues = [{ id: "far", lat: 51.55, lng: -0.1 }, { id: "near", lat: 51.46, lng: -0.14 }];
  expect(rankTonightPicks(picks, [-0.14, 51.46], venues, null, Date.parse("2026-12-10T12:00:00Z")).map((pick) => pick.key))
    .toEqual(["tonight-near", "tonight-far", "tomorrow-mate"]);
});

it("ranks pub events before general listings within the same day", () => {
  const event = { id: "event", placeName: "Arena", kind: "event" as const, title: "Evening show", source: { label: "Ticketmaster", url: "https://example.test" }, observedAt: "2026-12-10T12:00:00Z", confidence: "listed" as const };
  const quiz = { id: "quiz", placeName: "The pub", venueId: "pub", kind: "quiz" as const, title: "Pub quiz", source: { label: "The pub", url: "https://example.test" }, observedAt: "2026-12-10T12:00:00Z", confidence: "listed" as const };
  const picks = [
    { key: "general", at: "2026-12-10T18:00:00Z", mate: false, listing: event },
    { key: "pub-quiz", at: "2026-12-10T20:00:00Z", mate: false, listing: quiz },
  ];
  expect(rankTonightPicks(picks, null, []).map((pick) => pick.key)).toEqual(["pub-quiz", "general"]);
});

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

it("uses the chosen map area on Tonight and removes it when cleared", () => {
  window.history.replaceState(null, "", "/tonight");
  writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "clapham", label: "Clapham", center: [-0.138, 51.461] }, localStorage);
  let current: ReturnType<typeof useTonightDestinationIntent> = null;
  function Reader() { current = useTonightDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toMatchObject({ kind: "area", slug: "clapham" });
  act(() => writeDestinationIntent(null, localStorage));
  expect(current).toBeNull();
  act(() => root.unmount());
  clearMapChosenArea();
  window.history.replaceState(null, "", "/");
});

it.each(["llandudno", "durham"] as const)("keeps the chosen %s city on Tonight", (cityId) => {
  window.history.replaceState(null, "", "/tonight");
  writeMapChosenArea({ cityId, kind: "city", slug: cityId, label: cityId, }, localStorage);
  let current: ReturnType<typeof useTonightDestinationIntent> = null;
  function Reader() { current = useTonightDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toBe(cityId);
  act(() => root.unmount());
  clearMapChosenArea();
  window.history.replaceState(null, "", "/");
});

it("uses the city in the Vibes handoff URL", () => {
  window.history.replaceState(null, "", "/tonight?city=llandudno");
  writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "clapham", label: "Clapham", center: [-0.138, 51.461] }, localStorage);
  let current: ReturnType<typeof useTonightDestinationIntent> = null;
  function Reader() { current = useTonightDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toBe("llandudno");
  act(() => root.unmount());
  clearMapChosenArea();
  window.history.replaceState(null, "", "/");
});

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

it("clears a mismatched saved city after the London map handoff", () => {
  window.history.replaceState(null, "", "/tonight?city=london");
  writeMapChosenArea({ cityId: "durham", kind: "city", slug: "durham", label: "Durham" }, localStorage);
  let destination: ReturnType<typeof useTonightDestinationIntent> = null;
  function Reader() {
    destination = useTonightDestinationIntent();
    return createElement(TonightDestinationPicker, { destination });
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(createElement(Reader)));
  expect(destination).toBe("london");

  act(() => container.querySelector("button")?.click());
  const clearButton = [...container.querySelectorAll("button")].find((button) => button.textContent === "Clear destination");
  expect(clearButton).toBeDefined();
  act(() => clearButton?.click());

  expect(destination).toBeNull();
  expect(readMapChosenArea(localStorage)).toBeNull();
  expect(new URLSearchParams(window.location.search).has("city")).toBe(false);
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

it("does not restore a saved destination on a plain map visit", () => {
  writeDestinationIntent({ kind: "area", slug: "clapham", name: "Clapham", center: [-0.138, 51.461] });
  window.history.replaceState(null, "", "/map");
  let current: ReturnType<typeof useTonightDestinationIntent> = null;
  function Reader() { current = useDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toBeNull();
  act(() => root.unmount());
  writeDestinationIntent(null);
  window.history.replaceState(null, "", "/");
});

it("lets an explicit Tonight destination override the remembered map area", () => {
  window.history.replaceState(null, "", "/tonight?to=camden");
  writeMapChosenArea({ cityId: "london", kind: "night-area", slug: "clapham", label: "Clapham", center: [-0.138, 51.461] }, localStorage);
  let current: ReturnType<typeof useTonightDestinationIntent> = null;
  function Reader() { current = useTonightDestinationIntent(); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reader)));
  expect(current).toMatchObject({ kind: "area", slug: "camden" });
  act(() => root.unmount());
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
