// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWalkRoute } from "@/components/map/pubmap/useWalkRoute";
import { legDistances, legsToLineString, straightLegs, type WalkLeg, type WalkRouteResponse } from "@/lib/walkRoute";

const stops = "-0.1,51.5;-0.09,51.51";
const leg: WalkLeg = {
  fromIndex: 0, toIndex: 1, source: "ors",
  coordinates: [[-0.1, 51.5], [-0.1, 51.51], [-0.09, 51.51]],
};
const routed: WalkRouteResponse = { source: "ors", line: legsToLineString([leg]), legs: legDistances([leg]) };
let root: Root;
let container: HTMLDivElement;
let current: ReturnType<typeof useWalkRoute>;

function Route({ query, enabled }: { query: string; enabled: boolean }) {
  const route = useWalkRoute(query, enabled);
  useEffect(() => { current = route; }, [route]);
  return null;
}

async function render(enabled: boolean, query = stops) {
  await act(async () => root.render(createElement(Route, { query, enabled })));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(routed)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(["network", "rate limit", "deadline"])("retains a mapped route after a failed same-stop refresh: %s", async (failure) => {
  await render(true);
  expect(current).toEqual(routed);
  await render(false);

  if (failure === "network") vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  else if (failure === "rate limit") vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 429 }));
  else {
    vi.useFakeTimers();
    vi.mocked(fetch).mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
  }

  await render(true);
  if (failure === "deadline") await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  expect(current).toEqual(routed);
});

it.each([
  "-0.09,51.51;-0.1,51.5",
  "-0.1,51.5;-0.08,51.51",
])("does not reuse routing after the stop order or coordinates change: %s", async (query) => {
  await render(true);
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  await render(true, query);
  expect(current).toBeNull();
});

it("retains a fully routed path when a successful refresh returns estimates", async () => {
  await render(true);
  await render(false);
  const fallback = straightLegs([[-0.1, 51.5], [-0.09, 51.51]]);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    source: "straight", line: legsToLineString(fallback), legs: legDistances(fallback),
  }));
  await render(true);
  expect(current).toEqual(routed);
});

it.each([
  [[-0.09, 51.51], [-0.1, 51.5]],
  [[-0.1, 51.5], [-0.08, 51.51]],
] as const)("accepts fallback geometry for changed stops: %j", async (from, to) => {
  await render(true);
  const fallback = straightLegs([[...from], [...to]]);
  const response: WalkRouteResponse = {
    source: "straight", line: legsToLineString(fallback), legs: legDistances(fallback),
  };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(response));
  await render(true, `${from.join(",")};${to.join(",")}`);
  expect(current).toEqual(response);
});

it("combines complementary mixed refreshes without separating geometry from measurements", async () => {
  const query = "-0.1,51.5;-0.09,51.51;-0.08,51.52;-0.07,51.53";
  const fallback = straightLegs([[-0.1, 51.5], [-0.09, 51.51], [-0.08, 51.52], [-0.07, 51.53]]);
  const second: WalkLeg = {
    fromIndex: 1, toIndex: 2, source: "ors",
    coordinates: [[-0.09, 51.51], [-0.08, 51.51], [-0.08, 51.52]],
  };
  const third: WalkLeg = {
    fromIndex: 2, toIndex: 3, source: "ors",
    coordinates: [[-0.08, 51.52], [-0.07, 51.52], [-0.07, 51.53]],
  };
  const firstResponse: WalkRouteResponse = {
    source: "straight", line: legsToLineString([leg, fallback[1]!, fallback[2]!]),
    legs: [
      { fromIndex: 0, toIndex: 1, source: "ors", distanceKm: 1.81, midpoint: [-0.1, 51.508] },
      { fromIndex: 1, toIndex: 2, source: "straight", distanceKm: 1.31, midpoint: [-0.085, 51.515] },
      { fromIndex: 2, toIndex: 3, source: "straight", distanceKm: 1.31, midpoint: [-0.075, 51.525] },
    ],
  };
  const secondResponse: WalkRouteResponse = {
    source: "straight", line: legsToLineString([fallback[0]!, second, fallback[2]!]),
    legs: [
      { fromIndex: 0, toIndex: 1, source: "straight", distanceKm: 1.31, midpoint: [-0.095, 51.505] },
      { fromIndex: 1, toIndex: 2, source: "ors", distanceKm: 1.81, midpoint: [-0.08, 51.512] },
      firstResponse.legs[2]!,
    ],
  };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    source: "straight", line: legsToLineString(fallback), legs: legDistances(fallback),
  }));
  await render(true, query);
  await render(false, query);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(firstResponse));
  await render(true, query);
  expect(current).toEqual(firstResponse);
  await render(false, query);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(secondResponse));
  await render(true, query);
  expect(current).toEqual({
    source: "straight",
    line: { type: "FeatureCollection", features: [
      firstResponse.line.features[0], secondResponse.line.features[1], secondResponse.line.features[2],
    ] },
    legs: [firstResponse.legs[0], secondResponse.legs[1], secondResponse.legs[2]],
  });

  await render(false, query);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    source: "straight", line: legsToLineString(fallback), legs: legDistances(fallback),
  }));
  const retained = current;
  await render(true, query);
  expect(current).toEqual(retained);

  await render(false, query);
  const finalResponse: WalkRouteResponse = {
    source: "straight", line: legsToLineString([fallback[0]!, fallback[1]!, third]),
    legs: [secondResponse.legs[0]!, firstResponse.legs[1]!, {
      fromIndex: 2, toIndex: 3, source: "ors", distanceKm: 1.81, midpoint: [-0.07, 51.522],
    }],
  };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(finalResponse));
  await render(true, query);
  expect(current).toEqual({
    source: "ors",
    line: { type: "FeatureCollection", features: [
      firstResponse.line.features[0], secondResponse.line.features[1], finalResponse.line.features[2],
    ] },
    legs: [firstResponse.legs[0], secondResponse.legs[1], finalResponse.legs[2]],
  });
});

it("accepts a successful refresh for the same stops", async () => {
  await render(true);
  await render(false);
  const changedLeg: WalkLeg = { ...leg, coordinates: [[-0.1, 51.5], [-0.09, 51.5], [-0.09, 51.51]] };
  const refreshed = { source: "ors", line: legsToLineString([changedLeg]), legs: legDistances([changedLeg]) };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(refreshed));
  await render(true);
  expect(current).toEqual(refreshed);
});
