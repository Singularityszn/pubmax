// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const load = vi.fn(() => Promise.resolve([]));

beforeEach(() => {
  vi.resetModules();
  load.mockClear();
  Object.defineProperty(document, "fonts", { value: { load }, configurable: true });
  window.requestIdleCallback = ((run: () => void) => { run(); return 0; }) as typeof window.requestIdleCallback;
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
    expect(load.mock.calls).toEqual([
      ["1em 'Space Grotesk', 'Space Grotesk Fallback'"],
      ["1em 'Inter', 'Inter Fallback'"],
    ]);
  });

  it("asks for nothing on a visit that holds no face", async () => {
    await pinsVisible();
    expect(load).not.toHaveBeenCalled();
  });
});
