// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWalkRoute } from "@/components/map/pubmap/useWalkRoute";
import { encodeStops, legDistances, legsToLineString, type WalkLeg, type WalkRouteResponse } from "@/lib/walkRoute";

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
  current = useWalkRoute(query, enabled);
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

it("does not reuse another stop order when the new route fails", async () => {
  await render(true);
  vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
  await render(true, encodeStops([[-0.09, 51.51], [-0.1, 51.5]]));
  expect(current).toBeNull();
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
