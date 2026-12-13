// @vitest-environment jsdom
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { useCanvaslessShardBounds } from "@/components/map/pubmap/useCanvaslessShardBounds";
import { MAP_LOADING_SLOW_AFTER_MS } from "@/lib/mapLoadingCopy";
import type { MapBounds } from "@/lib/slimShards";

afterEach(() => vi.useRealTimers());

it("hands the current area to the loader after a stall and again after an area change", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const door = vi.fn<(bounds: MapBounds) => void>();
  const host = document.createElement("div");
  const root = createRoot(host);
  const cityView = { center: [-0.12, 51.5] as [number, number], zoom: 12 };
  function Harness({ center, scope }: { center: [number, number]; scope: string }) {
    const ref = useRef(door);
    useCanvaslessShardBounds(ref, { canvasUnavailable: false, canvasErrored: false, canvasAttempt: 0, waiting: true, scopeKey: scope, viewport: { center, zoom: 14 }, cityView });
    return null;
  }
  try {
    await act(async () => root.render(createElement(Harness, { center: [-0.12, 51.5], scope: "london" })));
    expect(door).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(MAP_LOADING_SLOW_AFTER_MS); });
    expect(door).toHaveBeenCalledOnce();
    await act(async () => root.render(createElement(Harness, { center: [-0.07, 51.52], scope: "london" })));
    expect(door).toHaveBeenCalledTimes(2);
    const second = door.mock.calls[1]![0];
    expect(second.west).toBeLessThan(-0.07);
    expect(second.east).toBeGreaterThan(-0.07);
    await act(async () => root.render(createElement(Harness, { center: [-2.24, 53.48], scope: "manchester" })));
    expect(door).toHaveBeenCalledTimes(2);
    await act(async () => { vi.advanceTimersByTime(MAP_LOADING_SLOW_AFTER_MS); });
    expect(door).toHaveBeenCalledTimes(3);
    expect(door.mock.calls[2]![0].west).toBeLessThan(-2.24);
  } finally {
    act(() => root.unmount());
  }
});
