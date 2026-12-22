// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import CrawlOfflineNote from "@/components/plan/CrawlOfflineNote";
import { QUIET_FOR_MS, useCrawlOfflinePack } from "@/components/plan/useCrawlOfflinePack";
import { CRAWL_OFFLINE_PACK_MESSAGE } from "@/lib/crawlOfflinePack";

// The service worker container as the crawl screen meets it: on a first visit
// no worker controls the page yet, and control arrives later as a
// controllerchange event, without the stops changing.
class FakeContainer extends EventTarget {
  controller: { postMessage: ReturnType<typeof vi.fn> } | null = null;
  /** Resolves once a worker is active, also for a page that it does not control. */
  ready = new Promise<{ active: FakeContainer["controller"] }>((resolve) => { this.starts = (active) => resolve({ active }); });
  starts!: (active: FakeContainer["controller"]) => void;
}

/** The page's network, as the browser reports it: each finished download reaches the observer. */
let arrives: () => void = () => {};
class FakeObserver {
  constructor(callback: () => void) { arrives = callback; }
  observe() {}
  disconnect() { arrives = () => {}; }
}
const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

let container: FakeContainer;
let root: Root | null = null;
let host: HTMLDivElement;

function Crawl({ ids }: { ids: string[] }) {
  return createElement(CrawlOfflineNote, { gap: useCrawlOfflinePack(ids, "plan") });
}

function render(ids: string[]) {
  act(() => {
    root ??= createRoot(host);
    root.render(createElement(Crawl, { ids }));
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("PerformanceObserver", FakeObserver);
  container = new FakeContainer();
  Object.defineProperty(navigator, "serviceWorker", { value: container, configurable: true });
  host = document.createElement("div");
  document.body.append(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  Reflect.deleteProperty(navigator, "connection");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useCrawlOfflinePack", () => {
  it("sends the pack only when the page has gone quiet", () => {
    const postMessage = vi.fn();
    container.controller = { postMessage };
    render(["venue-a", "venue-b"]);
    pass(QUIET_FOR_MS - 1);
    act(() => arrives());
    pass(QUIET_FOR_MS - 1);
    expect(postMessage).not.toHaveBeenCalled();
    pass(1);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({
      type: CRAWL_OFFLINE_PACK_MESSAGE,
      venueIds: ["venue-a", "venue-b"],
      planId: "plan",
    });
  });

  it("sends the pack once a worker takes control after the crawl opened", () => {
    render(["venue-a"]);
    const postMessage = vi.fn();
    pass(QUIET_FOR_MS);
    container.controller = { postMessage };
    act(() => {
      container.dispatchEvent(new Event("controllerchange"));
    });
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: CRAWL_OFFLINE_PACK_MESSAGE, venueIds: ["venue-a"], planId: "plan" });
    // A later controller change (a worker update) asks again, for the new worker.
    act(() => {
      container.dispatchEvent(new Event("controllerchange"));
    });
    expect(postMessage).toHaveBeenCalledTimes(2);
  });

  it.each([[false, 1], [true, 0]])("asks a worker that started without taking this page over (data saver %s)", async (saveData, asked) => {
    Object.defineProperty(navigator, "connection", { value: { saveData }, configurable: true });
    const postMessage = vi.fn();
    render(["venue-a"]);
    pass(QUIET_FOR_MS);
    // The first worker claimed the open pages while this one was still loading, so no controllerchange comes.
    await act(async () => { container.starts({ postMessage }); await container.ready; });
    expect(postMessage).toHaveBeenCalledTimes(asked);
  });

  it("stops listening once the crawl screen closes", () => {
    render(["venue-a"]);
    act(() => root?.unmount());
    root = null;
    const postMessage = vi.fn();
    container.controller = { postMessage };
    container.dispatchEvent(new Event("controllerchange"));
    pass(QUIET_FOR_MS);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("says how many stops the worker could not save, and asks again on Try again", () => {
    const postMessage = vi.fn();
    container.controller = { postMessage };
    const ids = ["venue-a", "venue-b", "venue-c"];
    const answer = (saved: string[], gone: string[] = [], plan = true) => act(() => {
      container.dispatchEvent(new MessageEvent("message", {
        data: { type: "pubmax:crawl-offline-pack-result", venueIds: ids, planId: "plan", saved, gone, plan },
      }));
    });
    render(ids);
    pass(QUIET_FOR_MS);
    expect(host.textContent).toBe("");
    answer(["venue-a", "venue-c"]);
    expect(host.textContent).toContain("1 of 3 stops is not saved on this device");
    act(() => host.querySelector("button")!.click());
    expect(host.textContent).toBe("");
    // The person is waiting now, so this ask does not wait for a quiet page.
    expect(postMessage).toHaveBeenCalledTimes(2);
    answer(ids);
    expect(host.textContent).toBe("");
    // Another try cannot save a pub that is gone, but it can still save one that failed.
    answer(["venue-a", "venue-c"], ["venue-b"]);
    expect(host.textContent).toContain("1 of 3 stops is not saved on this device");
    expect(host.querySelector("button")).toBeNull();
    answer(["venue-a"], ["venue-b"]);
    expect(host.querySelector("button")).not.toBeNull();
    // Every stop is here, but "back" from one of them would find no plan.
    answer(ids, [], false);
    expect(host.textContent).toContain("This plan is not saved on this device, so it will not open without signal.");
  });

  it("still sends nothing with data saver on, even after control arrives", () => {
    Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true });
    render(["venue-a"]);
    const postMessage = vi.fn();
    container.controller = { postMessage };
    act(() => {
      container.dispatchEvent(new Event("controllerchange"));
    });
    pass(QUIET_FOR_MS);
    expect(postMessage).not.toHaveBeenCalled();
  });
});
