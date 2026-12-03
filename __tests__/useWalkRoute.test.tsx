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

it("keeps the walking legs of a mixed route when a refresh routes fewer legs", async () => {
  const query = "-0.1,51.5;-0.09,51.51;-0.08,51.52";
  const fallback = straightLegs([[-0.1, 51.5], [-0.09, 51.51], [-0.08, 51.52]]);
  const estimate: WalkRouteResponse = {
    source: "straight", line: legsToLineString(fallback), legs: legDistances(fallback),
  };
  const mixedLegs = [leg, fallback[1]!];
  const mixed: WalkRouteResponse = {
    source: "straight", line: legsToLineString(mixedLegs), legs: legDistances(mixedLegs),
  };
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(estimate));
  await render(true, query);
  expect(current).toEqual(estimate);

  await render(false, query);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(mixed));
  await render(true, query);
  expect(current).toEqual(mixed);

  await render(false, query);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(estimate));
  await render(true, query);
  expect(current).toEqual(mixed);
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
