// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const load = vi.fn(() => Promise.resolve([]));
let idle: Array<() => void> = [];

beforeEach(() => {
  vi.resetModules();
  load.mockClear();
  idle = [];
  Object.defineProperty(document, "fonts", { value: { load }, configurable: true });
  window.requestIdleCallback = ((run: () => void) => {
    idle.push(run);
    return idle.length;
  }) as typeof window.requestIdleCallback;
  const root = document.documentElement;
  delete root.dataset.faceHold;
  root.style.setProperty("--font-display", "'Space Grotesk', 'Space Grotesk Fallback'");
  root.style.setProperty("--font-body", "'Inter', 'Inter Fallback'");
});

async function pinsVisible() {
  const { markPubmaxTiming } = await import("@/lib/performanceMarks");
  markPubmaxTiming("pubmax:pins-visible");
}

describe("warming the held faces", () => {
  it("loads both held faces once, after the pins are visible", async () => {
    document.documentElement.dataset.faceHold = "on";
    const { markPubmaxTiming } = await import("@/lib/performanceMarks");
    markPubmaxTiming("pubmax:first-pins");
    expect(load).not.toHaveBeenCalled();
    markPubmaxTiming("pubmax:pins-visible");
    markPubmaxTiming("pubmax:pins-visible");
    // Nothing is asked for until the page is idle.
    expect(load).not.toHaveBeenCalled();
    idle.splice(0).forEach((run) => run());
    expect(load.mock.calls).toEqual([
      ["1em 'Space Grotesk', 'Space Grotesk Fallback'"],
      ["1em 'Inter', 'Inter Fallback'"],
    ]);
  });

  it("asks for nothing on a visit that holds no face", async () => {
    await pinsVisible();
    idle.splice(0).forEach((run) => run());
    expect(load).not.toHaveBeenCalled();
  });
});

describe("releasing the held faces", () => {
  it("gives the faces back when the reader leaves the map, and keeps them held on it", async () => {
    const { releaseHeldFacesOffMap } = await import("@/lib/faceHold");
    const root = document.documentElement;
    root.dataset.faceHold = "on";
    releaseHeldFacesOffMap("/map/london");
    expect(root.dataset.faceHold).toBe("on");
    releaseHeldFacesOffMap("/plan");
    expect(root.dataset.faceHold).toBeUndefined();
  });
});
