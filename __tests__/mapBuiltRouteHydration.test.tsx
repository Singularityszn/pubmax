// @vitest-environment jsdom

import { act, createElement, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useBuiltRouteHydration } from "@/components/map/pubmap/useBuiltRouteHydration";
import { useMapPlanPresentation } from "@/components/map/pubmap/useMapPlanCoordinator";
import { warmVenueDetail, type VenueDetailLookupResult } from "@/lib/warmVenueDetail";
import type { Venue } from "@/lib/venues";
import { routeToLegTimes, routeToLine, routeToStops } from "@/lib/mapGeoJson";

vi.mock("@/lib/warmVenueDetail", () => ({ warmVenueDetail: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const pubs = [
  { id: "west", name: "West", longitude: -0.14, latitude: 51.51 },
  { id: "east", name: "East", longitude: -0.12, latitude: 51.52 },
] as Venue[];
const builtIds = ["west", "removed", "east"];
let root: Root;
let host: HTMLDivElement;
let resolveLookup: (result: VenueDetailLookupResult) => void;

function Probe({ requestedIds = builtIds, initialVenues = [] }: { requestedIds?: string[]; initialVenues?: Venue[] }) {
  const [details, setDetails] = useState(() => new Map(initialVenues.map((venue) => [venue.id, venue])));
  const venueById = useMemo(() => new Map([...pubs.map((venue) => [venue.id, venue] as const), ...details]), [details]);
  const settledBuiltStopIds = useBuiltRouteHydration({ venueDataReady: true, builtIds: requestedIds, venueById, setDetailById: setDetails });
  const result = useMapPlanPresentation({
    mode: "build", builtIds: requestedIds, routeMapped: true, suggestedRoute: [], activePlanRoute: [], venueById, settledBuiltStopIds,
  });
  const stops = result.routeForMap;
  return createElement("output", {
    "data-areas": stops.map((stop) => venueById.get(stop.id)?.locality).join("|"),
    "data-labels": routeToStops(stops).features.map((stop) => stop.properties?.label).join(","),
    "data-lines": routeToLine(stops).features.length,
    "data-times": routeToLegTimes(stops).features.length,
  }, JSON.stringify({ pending: result.routePending, ids: stops.map((venue) => venue.id) }));
}

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  vi.mocked(warmVenueDetail).mockImplementation(() => new Promise((resolve) => { resolveLookup = resolve; }));
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

it.each(["missing", "failed"] as const)("settles a %s route stop without dropping the valid stops", async (status) => {
  act(() => root.render(createElement(Probe)));
  expect(JSON.parse(host.textContent ?? "{}")).toEqual({ pending: true, ids: ["west", "east"] });
  expect(host.querySelector("output")?.dataset).toMatchObject({ labels: "1,3", lines: "0", times: "0" });
  await act(async () => resolveLookup({ status }));
  expect(JSON.parse(host.textContent ?? "{}")).toEqual({ pending: false, ids: ["west", "east"] });
  expect(host.querySelector("output")?.dataset).toMatchObject({ labels: "1,3", lines: "0", times: "0" });
  act(() => root.render(createElement(Probe)));
  expect(JSON.parse(host.textContent ?? "{}")).toEqual({ pending: false, ids: ["west", "east"] });
});

it("keeps a historical walking-link stop after canonical detail hydration", async () => {
  act(() => root.render(createElement(Probe, { requestedIds: ["west", "venue-aihlwx", "east"] })));
  expect(JSON.parse(host.textContent ?? "{}")).toEqual({ pending: true, ids: ["west", "east"] });
  await act(async () => resolveLookup({ status: "found", venue: { ...pubs[0]!, id: "venue-7qifhm" } }));
  expect(JSON.parse(host.textContent ?? "{}")).toEqual({ pending: false, ids: ["west", "venue-7qifhm", "east"] });
  expect(warmVenueDetail).toHaveBeenCalledTimes(1);
});

it("opens a national crawl in order without sending base pubs to city detail", async () => {
  const requestedIds = ["venue-uk-w127612101", "venue-uk-n1807313262", "venue-uk-n27402368"];
  vi.stubGlobal("fetch", async (url: string) => {
    const id = url.split("/").at(-1);
    if (!url.startsWith("/api/uk-base/") || !id || !requestedIds.includes(id)) return new Response(null, { status: 404 });
    return Response.json({ pub: { id, name: "York pub", address: "York", lat: 53.95, lng: -1.07, kind: "pub", listedPint: [390,"2026-12-16"] } });
  });
  try {
    await act(async () => root.render(createElement(Probe, { requestedIds })));
    expect(JSON.parse(host.textContent!)).toEqual({ pending: false, ids: requestedIds });
    expect(warmVenueDetail).not.toHaveBeenCalled();
    expect(host.querySelector("output")?.dataset.areas).toBe("York|York|York");
  } finally { vi.unstubAllGlobals(); }
});
