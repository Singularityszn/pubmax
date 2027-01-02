// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const load = vi.fn((): Promise<unknown[]> => Promise.resolve([{}]));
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
});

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
      ['1em "Bricolage Grotesque"'],
      ['1em "Plus Jakarta Sans"'],
    ]);
  });

  it.each([
    ["shows the faces when both are here", () => Promise.resolve([{}]), undefined],
    ["keeps the fallbacks when a face cannot load", () => Promise.reject(new Error("offline")), "on"],
  ] as const)("%s", async (_, answer, hold) => {
    document.documentElement.dataset.faceHold = "on";
    load.mockImplementationOnce(answer);
    const { warmHeldFaces } = await import("@/lib/faceHold");
    warmHeldFaces();
    idle.splice(0).forEach((run) => run());
    await new Promise((done) => setTimeout(done, 0));
    expect(document.documentElement.dataset.faceHold).toBe(hold);
  });
});
