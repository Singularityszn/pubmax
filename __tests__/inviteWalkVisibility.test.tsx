// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import WalkFrame from "@/app/invite/[token]/InvitePageView";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("starts the Walk once when the route enters the viewport", async () => {
  let report!: IntersectionObserverCallback;
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) { report = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(WalkFrame, null, "route")));
    const frame = container.firstElementChild!;
    expect(frame.getAttribute("data-walk-visible")).toBe("false");
    await act(async () => report([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(frame.getAttribute("data-walk-visible")).toBe("true");
    expect(disconnect).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
