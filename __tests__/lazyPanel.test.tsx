// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { lazyPanel, SEARCH_CHUNK_RELOAD_KEY } from "@/components/map/lazyPanel";

vi.mock("@/components/map/pubmap/MapPlannerPanel", () => {
  throw new Error("chunk failed");
});
vi.mock("@/components/map/ChooseAreaSheet", () => {
  throw new Error("chunk failed");
});
vi.mock("@/components/map/CitySuggestBanner", () => {
  throw new Error("chunk failed");
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

// A map panel whose chunk fails to load fails inside itself. The old bare
// React.lazy cached the rejected import and threw it to app/error.tsx, which
// replaced the whole map with "We couldn’t load this page." (QA finding F03).

function Ready({ word }: { word: string }) {
  return createElement("p", { "data-testid": "ready" }, word);
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

let root: Root | null = null;
let host: HTMLElement | null = null;

function mount(node: React.ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("lazyPanel", () => {
  it("renders the panel once its chunk arrives", async () => {
    const Panel = lazyPanel<{ word: string }>(
      () => Promise.resolve({ default: Ready }),
      "Panel did not open.",
    );
    const el = mount(createElement(Panel, { word: "hello" }));
    await flush();
    expect(el.querySelector("[data-testid=ready]")?.textContent).toBe("hello");
    expect(el.querySelector(".lazyPanelFailed")).toBeNull();
  });

  it("keeps a failed chunk inside the panel instead of throwing to the app boundary", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Panel = lazyPanel<{ word: string }>(
      () => Promise.reject(new Error("ChunkLoadError")),
      "Panel did not open.",
    );
    const el = mount(createElement(Panel, { word: "hello" }));
    await flush();
    const failed = el.querySelector(".lazyPanelFailed");
    expect(failed?.getAttribute("role")).toBe("alert");
    expect(failed?.textContent).toContain("Panel did not open.");
    expect(failed?.querySelector("button")?.textContent).toBe("Try again");
  });

  it("keeps the page when Try again is pressed with no connection", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const reload = vi.fn();
    vi.stubGlobal("location", { href: "https://pubmaxxing.com/map", reload });
    const error = Object.assign(new Error("no connection"), { name: "ChunkLoadError" });
    const Panel = lazyPanel<{ word: string }>(() => Promise.reject(error), "Panel did not open.");
    const el = mount(createElement(Panel, { word: "hello" }));
    await flush();
    act(() => el.querySelector<HTMLButtonElement>(".lazyPanelFailed button")!.click());
    await flush();
    expect(el.querySelector(".lazyPanelFailed")).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("asks for the import again on Try again, so a recovered network opens the panel", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const load = vi
      .fn<() => Promise<{ default: typeof Ready }>>()
      .mockRejectedValueOnce(new Error("ChunkLoadError"))
      .mockResolvedValue({ default: Ready });
    const Panel = lazyPanel<{ word: string }>(load, "Panel did not open.");
    const el = mount(createElement(Panel, { word: "back" }));
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(el.querySelector(".lazyPanelFailed")).not.toBeNull();

    act(() => {
      el.querySelector<HTMLButtonElement>(".lazyPanelFailed button")!.click();
    });
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(el.querySelector(".lazyPanelFailed")).toBeNull();
    expect(el.querySelector("[data-testid=ready]")?.textContent).toBe("back");
  });

  it.each(["available", "blocked"] as const)(
    "allows explicit recovery after a failed reload with %s storage",
    async (storage) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const href = "https://pubmaxxing.com/map?city=london#search";
      const reload = vi.fn();
      vi.stubGlobal("location", { href, reload });
      if (storage === "blocked") {
        const refuse = () => { throw new DOMException("Storage blocked", "SecurityError"); };
        vi.stubGlobal("sessionStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
      } else {
        sessionStorage.removeItem(SEARCH_CHUNK_RELOAD_KEY);
      }
      let online = false;
      const error = Object.assign(new Error("Search chunk unavailable"), { name: "ChunkLoadError" });
      const load = () => online ? Promise.resolve({ default: Ready }) : Promise.reject(error);
      const Panel = lazyPanel<{ word: string }>(load, "Panel did not open.", null, SEARCH_CHUNK_RELOAD_KEY);
      const el = mount(createElement(Panel, { word: "first" }));
      await act(async () => {});
      expect(el.querySelector(".lazyPanelFailed")).not.toBeNull();
      expect(reload).not.toHaveBeenCalled();

      await act(async () => {
        el.querySelector<HTMLButtonElement>(".lazyPanelFailed button")!.click();
      });
      expect(reload).toHaveBeenCalledTimes(1);
      if (storage === "available") {
        expect(sessionStorage.getItem(SEARCH_CHUNK_RELOAD_KEY)).toBe(href);
      }

      act(() => root!.unmount());
      host!.remove();
      const ReloadedPanel = lazyPanel<{ word: string }>(load, "Panel did not open.", null, SEARCH_CHUNK_RELOAD_KEY);
      const reloaded = mount(createElement(ReloadedPanel, { word: "recovered" }));
      await act(async () => {});
      expect(reloaded.querySelector(".lazyPanelFailed")).not.toBeNull();
      expect(reload).toHaveBeenCalledTimes(1);

      await act(async () => {
        reloaded.querySelector<HTMLButtonElement>(".lazyPanelFailed button")!.click();
      });
      expect(reload).toHaveBeenCalledTimes(2);
      expect(location.href).toBe(href);

      online = true;
      await act(async () => {
        reloaded.querySelector<HTMLButtonElement>(".lazyPanelFailed button")!.click();
      });
      expect(reloaded.querySelector("[data-testid=ready]")?.textContent).toBe("recovered");
      expect(reloaded.querySelector(".lazyPanelFailed")).toBeNull();
      expect(reload).toHaveBeenCalledTimes(2);
      if (storage === "available") {
        expect(sessionStorage.getItem(SEARCH_CHUNK_RELOAD_KEY)).toBeNull();
      }
    },
  );
});

describe("the map's intent panels", () => {
  it("keep a planner whose code did not arrive inside its own panel", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { MapPlannerPanel } = await import("@/components/map/pubmap/intentPanels");
    const el = mount(createElement("main", null, createElement(MapPlannerPanel as unknown as () => null)));
    await flush();
    await flush();
    expect(el.querySelector("main [role=alert]")).not.toBeNull();
  });

  it("keep the map when the areas or the location question do not arrive", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { ChooseAreaSheet, CitySuggestBanner } = await import("@/components/map/pubmap/tapPanels");
    const el = mount(createElement("main", null,
      createElement("canvas"),
      createElement(ChooseAreaSheet as unknown as () => null),
      createElement(CitySuggestBanner as unknown as () => null)));
    await flush();
    await flush();
    expect(el.querySelector("canvas")).not.toBeNull();
    expect([...el.querySelectorAll("[role=alert]")].map((alert) => alert.textContent)).toEqual(["Couldn't load areas.Try again"]);
  });
});
