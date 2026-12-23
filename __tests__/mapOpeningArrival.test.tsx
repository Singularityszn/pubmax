// @vitest-environment jsdom

import { act, createElement, Fragment, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { BoroughBoundsContext } from "@/components/map/boroughBoundsContext";
import { useMapOpeningArrival, useMapQueryArrival, useNamedMapAreaArrival } from "@/components/map/useMapOpeningArrival";
import { getCity } from "@/lib/cities";
import { mapAreaOpeningView, parseMapAreaArrival } from "@/lib/mapAreaArrival";
import { openingViewportFrom } from "@/lib/pubMap";
import ChooseAreaSheet from "@/components/map/ChooseAreaSheet";
import FirstRunTour from "@/components/onboarding/FirstRunTour";
import { firstRunTourRequested, requestFirstRunTour } from "@/lib/firstRunTourRequest";
import { setMapFirstVisitArrivalCardVisible } from "@/lib/mapFirstVisitArrivalGate";
import { stampMapSurfaceHistory } from "@/lib/mapSurfaceHistory";
import { promptBudgetHolder } from "@/lib/promptBudget";
import { DEFAULT_NIGHT_PROFILE_INPUT } from "@/lib/nightProfile";
import { writeDeviceNightProfile } from "@/lib/nightProfileClient";

vi.mock("next/navigation", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  usePathname: () => window.location.pathname,
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => window.history.replaceState(null, "", "/"));

it("offers the device's saved area in the area picker without selecting it", async () => {
  localStorage.clear();
  writeDeviceNightProfile({ ...DEFAULT_NIGHT_PROFILE_INPUT, context: { ...DEFAULT_NIGHT_PROFILE_INPUT.context, nightArea: "camden" } });
  const host = document.createElement("div");
  const root = createRoot(host);
  const onPick = vi.fn();
  try {
    act(() => root.render(createElement(ChooseAreaSheet, { cityId: "london", venues: [], onPick })));
    await vi.waitFor(() => expect(host.textContent).toContain("Saved on this device"));
    expect(onPick).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    localStorage.clear();
  }
});

it("does not turn a saved destination into an explicit map link", () => {
  localStorage.setItem("pubmax:destination-intent:v1", JSON.stringify({ kind: "area", slug: "clapham", name: "Clapham", center: [-0.14, 51.46] }));
  window.history.replaceState(null, "", "/map");
  const root = createRoot(document.createElement("div"));
  let search = "";
  function Opening() {
    search = useMapOpeningArrival({ cityId: "london", cityDisplayName: "London", placeArrival: null, nationalBrowse: false }).search;
    return null;
  }
  try {
    act(() => root.render(createElement(Opening)));
    expect(search).toBe("");
  } finally {
    act(() => root.unmount());
    localStorage.removeItem("pubmax:destination-intent:v1");
  }
});

it("keeps the opening lifecycle when search writes a query and selects a pub", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  let opening: ReturnType<typeof useMapOpeningArrival> | undefined;
  function MapOpening() {
    const arrival = useMapOpeningArrival({
      cityId: "london", cityDisplayName: "London", placeArrival: null, nationalBrowse: false,
    });
    opening = arrival;
    return createElement("span", null, arrival.frame.needsOpeningResolution ? "Opening near you" : "Opening a link");
  }
  window.history.replaceState(null, "", "/map");
  try {
    act(() => root.render(createElement(MapOpening)));
    const originalFrame = opening!.frame;
    for (const query of ["?q=Churchill+Arms", "?q=Churchill+Arms&sel=venue-17h8293", "?q=Soho"]) {
      window.history.replaceState(null, "", `/map${query}`);
      act(() => root.render(createElement(MapOpening)));
      expect(opening!.search).toBe("");
      expect(opening!.frame).toBe(originalFrame);
      expect(host.textContent).toBe("Opening near you");
    }
  } finally {
    act(() => root.unmount());
  }
});

it("opens the named city area before a saved viewport and keeps its name after URL sync", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  function NamedAreaMap() {
    const opening = useMapOpeningArrival({
      cityId: "london", cityDisplayName: "London", placeArrival: null, nationalBrowse: false,
    });
    const explicit = mapAreaOpeningView(opening.area, getCity("london").mapView);
    const view = openingViewportFrom(
      { center: [-0.3, 51.45], zoom: 11, pitch: 0, bearing: 0 },
      null,
      explicit,
    );
    return createElement("output", null, JSON.stringify({ name: opening.area?.name, view }));
  }
  window.history.replaceState(null, "", "/map?area=piccadilly-soho");
  try {
    act(() => root.render(createElement(NamedAreaMap)));
    expect(JSON.parse(host.textContent!)).toMatchObject({
      name: "Piccadilly & Soho", view: { center: [-0.134, 51.511], zoom: 14 },
    });
    window.history.replaceState(null, "", "/map?q=Churchill+Arms");
    act(() => root.render(createElement(NamedAreaMap)));
    expect(JSON.parse(host.textContent!).name).toBe("Piccadilly & Soho");
  } finally {
    act(() => root.unmount());
  }
});

it("rejects unknown areas and areas from another city", () => {
  expect(parseMapAreaArrival("?to=clapham", "london")?.slug).toBe("clapham");
  expect(parseMapAreaArrival("?to=clapham", "manchester")).toBeNull();
  expect(parseMapAreaArrival("?area=piccadilly-soho", "manchester")).toBeNull();
  expect(parseMapAreaArrival("?area=unknown", "london")).toBeNull();
  expect(parseMapAreaArrival("?area=https%3A%2F%2Fexample.com", "london")).toBeNull();
  expect(parseMapAreaArrival("?area=piccadilly-soho&q=Churchill+Arms", "london")).toBeNull();
  expect(parseMapAreaArrival("?area=piccadilly-soho&sel=venue-17h8293", "london")).toBeNull();
});

it("consumes a pending named area when the reader takes the camera before venue loading ends", async () => {
  const root = createRoot(document.createElement("div"));
  const onSelect = vi.fn();
  const readerActed = { current: false };
  const area = parseMapAreaArrival("?area=piccadilly-soho", "london");
  function Opening({ ready }: { ready: boolean }) {
    useNamedMapAreaArrival({ area, ready, readerActed, onSelect });
    return null;
  }
  try {
    await act(async () => root.render(createElement(Opening, { ready: false })));
    readerActed.current = true;
    await act(async () => root.render(createElement(Opening, { ready: false })));
    await act(async () => root.render(createElement(Opening, { ready: true })));
    expect(onSelect).not.toHaveBeenCalled();
    readerActed.current = false;
    await act(async () => root.render(createElement(Opening, { ready: false })));
    await act(async () => root.render(createElement(Opening, { ready: true })));
    expect(onSelect).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

it.each(["venue-list", "filters", "search", "drink", "layers"])("keeps the phone tour out of the open %s surface", async (id) => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  window.history.replaceState(stampMapSurfaceHistory(null, [{ id, title: id }], ""), "", "/map");
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(FirstRunTour)));
    expect(host.querySelector(".tourScrim")).toBeNull();
    expect(promptBudgetHolder()).toBeNull();
    expect(localStorage.getItem("pubmax-tour-v2-done")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
  }
});

it("keeps the phone welcome eligible until the reader asks for tips or dismisses it", async () => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  window.history.replaceState(null, "", "/map");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(FirstRunTour)));
    expect(host.querySelector(".tourScrim")).toBeNull();
    expect(promptBudgetHolder()).toBeNull();
    expect(localStorage.getItem("pubmax-tour-v2-done")).toBeNull();

    await act(async () => requestFirstRunTour());
    expect(host.querySelector(".tourScrim")).not.toBeNull();
    expect(promptBudgetHolder()).toBeNull();
    await act(async () => (host.querySelector<HTMLButtonElement>(".tourClose"))?.click());
    await vi.waitFor(() => expect(host.querySelector(".tourScrim")).toBeNull());
    expect(firstRunTourRequested()).toBe(false);
    expect(localStorage.getItem("pubmax-tour-v2-done")).toBe("1");

    await act(async () => requestFirstRunTour());
    expect(host.querySelector(".tourScrim")).not.toBeNull();
    window.history.replaceState(null, "", "/borough");
    await act(async () => root.render(createElement(FirstRunTour)));
    expect(host.querySelector(".tourScrim")).toBeNull();
    expect(firstRunTourRequested()).toBe(false);
    window.history.replaceState(null, "", "/map");
    await act(async () => root.render(createElement(FirstRunTour)));
    expect(host.querySelector(".tourScrim")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
  }
});

it.each([false, true])("keeps a deferred tour behind area selection (opening=%s)", async (opening) => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  window.history.replaceState(null, "", "/map");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const picker = createElement(ChooseAreaSheet, {
    cityId: "london", venues: [], showOpeningProgress: opening, onPick: () => {},
  });
  const render = (area: boolean, tour: boolean) => root.render(createElement(StrictMode, null,
    createElement(Fragment, null, area ? picker : null, tour ? createElement(FirstRunTour) : null),
  ));
  try {
    setMapFirstVisitArrivalCardVisible(true);
    await act(async () => render(true, false));
    await act(async () => setMapFirstVisitArrivalCardVisible(false));
    await act(async () => render(true, true));
    expect(host.querySelector(".chooseAreaSheet")).not.toBeNull();
    expect(host.querySelector(".tourScrim")).toBeNull();
    expect(promptBudgetHolder()).toBeNull();
    expect(window.localStorage.getItem("pubmax-tour-v2-done")).toBeNull();

    await act(async () => render(false, true));
    expect(host.querySelector(".tourScrim")).not.toBeNull();
    expect(promptBudgetHolder()).toBe("first-run-tour");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    setMapFirstVisitArrivalCardVisible(false);
    window.localStorage.clear();
    window.sessionStorage.clear();
  }
});

it("applies an untouched named arrival once when its venues become ready", async () => {
  const root = createRoot(document.createElement("div"));
  const onSelect = vi.fn();
  const readerActed = { current: false };
  const area = parseMapAreaArrival("?area=piccadilly-soho", "london");
  function Opening({ ready }: { ready: boolean }) {
    useNamedMapAreaArrival({ area, ready, readerActed, onSelect });
    return null;
  }
  try {
    await act(async () => root.render(createElement(Opening, { ready: false })));
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => root.render(createElement(Opening, { ready: true })));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(area);
    await act(async () => root.render(createElement(Opening, { ready: true })));
    expect(onSelect).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});

it.each([true, false])("uses a borough centre only without a published frame (framed=%s)", (framed) => {
  const root = createRoot(document.createElement("div"));
  const moveMapCameraTo = vi.fn();
  const setSearchFitToken = vi.fn();
  const locality = { name: "Bromley", borough: "Bromley", lng: 0.02, lat: 51.4 };
  function Opening({ matchCount }: { matchCount: number }) {
    useMapQueryArrival({
      arrivalSearch: "?q=Bromley", currentQuery: "Bromley", mapReady: true, selectedVenueId: "",
      matchCount, localities: [locality], readerActed: { current: false },
      claimQuery: vi.fn(), setSearchFitToken, moveMapCameraTo,
    });
    return null;
  }
  vi.useFakeTimers();
  try {
    for (const matchCount of [0, 3]) {
      act(() => root.render(createElement(BoroughBoundsContext.Provider, {
        value: framed ? [["Bromley", -0.05, 51.28, 0.18, 51.44]] : [],
      }, createElement(Opening, { matchCount }))));
      act(() => { vi.runOnlyPendingTimers(); });
    }
    expect(moveMapCameraTo).toHaveBeenCalledTimes(framed ? 0 : 1);
    expect(setSearchFitToken).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
});
