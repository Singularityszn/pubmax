// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAP_PIN_READY_CEILING_MS, MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";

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

  it("uses the existing map readiness ceiling when no pin arrives", async () => {
    const { afterAnalyticsStartup } = await import("@/lib/analyticsStartup");
    const start = vi.fn();
    afterAnalyticsStartup(start);
    await vi.advanceTimersByTimeAsync(MAP_PIN_READY_CEILING_MS - 1);
    expect(start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(33);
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

  it("uses a task after load when idle callbacks are unavailable", async () => {
    window.history.replaceState(null, "", "/privacy");
    vi.stubGlobal("requestIdleCallback", undefined);
    const { afterAnalyticsStartup } = await import("@/lib/analyticsStartup");
    const start = vi.fn();
    afterAnalyticsStartup(start);
    expect(start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(start).toHaveBeenCalledOnce();
  });

  it("keeps SDKs deferred while hidden and starts after the return frame", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { afterAnalyticsStartup } = await import("@/lib/analyticsStartup");
    const start = vi.fn();
    afterAnalyticsStartup(start);
    window.dispatchEvent(new Event(MAP_PIN_REVEAL_EVENT));
    await vi.advanceTimersByTimeAsync(32);
    expect(start).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(32);
    expect(start).toHaveBeenCalledOnce();
  });

  it("can cancel a queued SDK without releasing it", async () => {
    const { afterAnalyticsStartup } = await import("@/lib/analyticsStartup");
    const start = vi.fn();
    const cancel = afterAnalyticsStartup(start);
    cancel();
    window.dispatchEvent(new Event(MAP_PIN_REVEAL_EVENT));
    await vi.advanceTimersByTimeAsync(32);
    expect(start).not.toHaveBeenCalled();
  });
});
