// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import FairPintMapLoader, { warmFairPintMap } from "@/components/map/fairpint/FairPintMapLoader";
import { FAIR_PINT_KEY } from "@/lib/fairPint";
import { MAP_FIRST_VISIT_ARRIVAL_CHANGE_EVENT } from "@/lib/mapFirstVisitArrivalGate";

// A failed production chunk remains rejected for the document's lifetime.
vi.mock("@/components/map/fairpint/FairPintMap", () => {
  throw Object.assign(new Error("Map chunk transfer interrupted"), { name: "ChunkLoadError" });
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("lets Retry restart the document after an interrupted preload without losing the saved price", async () => {
  const reload = vi.fn();
  vi.stubGlobal("location", { reload });
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const host = document.createElement("div");
  const root = createRoot(host);
  localStorage.setItem(FAIR_PINT_KEY, JSON.stringify({ pence: 690 }));
  window.__pubmaxEarlyFairPint = { pence: 690, releases: 0, dragging: true };
  try {
    warmFairPintMap();
    await vi.dynamicImportSettled();
    await act(async () => {
      root.render(<FairPintMapLoader loading={<p>Loading</p>} cityId="london" />);
    });
    await act(async () => { frame!(0); });
    expect(host.querySelector("[role=alert]")).toBeNull();

    await act(async () => {
      window.__pubmaxEarlyFairPint!.dragging = false;
      window.dispatchEvent(new Event(MAP_FIRST_VISIT_ARRIVAL_CHANGE_EVENT));
      await vi.dynamicImportSettled();
    });
    expect(host.querySelector("[role=alert]")).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();

    await act(async () => {
      const retry = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Retry loading map");
      expect(retry).toBeDefined();
      retry!.click();
    });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(FAIR_PINT_KEY)!)).toEqual({ pence: 690 });
  } finally {
    act(() => root.unmount());
    delete window.__pubmaxEarlyFairPint;
    localStorage.removeItem(FAIR_PINT_KEY);
    vi.unstubAllGlobals();
  }
});
