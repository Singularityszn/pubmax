// @vitest-environment jsdom

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWalkRoute } from "@/components/map/pubmap/useWalkRoute";
import { straightLegs, type WalkLeg, type WalkRouteResponse } from "@/lib/walkRoute";
import { legDistances, legsToLineString } from "@/lib/walkRouteDraw";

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

it.each([
  "-0.09,51.51;-0.1,51.5",
  "-0.1,51.5;-0.08,51.51",
])("does not reuse routing after the stop order or coordinates change: %s", async (query) => {
  await render(true);
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  await render(true, query);
  expect(current).toBeNull();
});

const straightAnswer = (count: number) => {
  const legs = straightLegs(Array.from({ length: count }, (_, index) => [index / 1000, 51.5] as const));
  const answer = legs.map((each) => each.toIndex < 12 && count > 12 ? { ...each, source: "ors" as const } : each);
  return { source: "straight", line: legsToLineString(answer), legs: legDistances(answer) } satisfies WalkRouteResponse;
};

it.each([
  ["asks once more for a missing leg, after the router's minute", 2, 2],
  ["never asks again when only a leg past the routed stops is missing", 13, 1],
])("%s", async (_name, count, asked) => {
  vi.useFakeTimers();
  vi.mocked(fetch).mockImplementation(async () => Response.json(straightAnswer(count)));
  await render(true);
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(300_000));
  expect(fetch).toHaveBeenCalledTimes(asked);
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
