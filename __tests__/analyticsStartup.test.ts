// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 16));
  window.history.replaceState(null, "", "/map");
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("visitor analytics startup", () => {
  it("waits for a pin frame before releasing optional SDKs", async () => {
    const { afterAnalyticsStartup } = await import("@/lib/analyticsStartup");
    const start = vi.fn();
    afterAnalyticsStartup(start);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(start).not.toHaveBeenCalled();
    window.dispatchEvent(new Event(MAP_PIN_REVEAL_EVENT));
    await vi.advanceTimersByTimeAsync(16);
    expect(start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(16);
    expect(start).toHaveBeenCalledOnce();
  });

  it("requires load and idle away from the map", async () => {
    window.history.replaceState(null, "", "/privacy");
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const idle = vi.fn();
    vi.stubGlobal("requestIdleCallback", idle);
    const { afterAnalyticsStartup } = await import("@/lib/analyticsStartup");
    const start = vi.fn();
    afterAnalyticsStartup(start);
    expect(idle).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("load"));
    expect(start).not.toHaveBeenCalled();
    idle.mock.calls[0]![0]();
    expect(start).toHaveBeenCalledOnce();
  });
});
