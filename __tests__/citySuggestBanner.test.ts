import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "@/__tests__/helpers/memoryStorage";

type WindowLike = {
  sessionStorage: Storage;
  localStorage: Storage;
  navigator?: Navigator;
  location?: {
    pathname: string;
    search: string;
  };
  matchMedia?: (query: string) => {
    matches: boolean;
    addEventListener: () => void;
    removeEventListener: () => void;
  };
  addEventListener?: (type: string, listener: EventListener) => void;
  removeEventListener?: (type: string, listener: EventListener) => void;
  dispatchEvent?: (event: Event) => boolean;
};

function installWindow(session: Storage, local = memoryStorage()): void {
  setWindow({
    sessionStorage: session,
    localStorage: local,
  });
}

function setWindow(window: WindowLike): void {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: window,
  });
}

function clearWindow(): void {
  Reflect.deleteProperty(globalThis, "window");
}

afterEach(() => {
  clearWindow();
  vi.resetModules();
  vi.unstubAllGlobals();
});

describe("CitySuggestBanner opt-in geo", () => {
  beforeEach(() => {
    installWindow(memoryStorage());
  });

  it("does not call getCurrentPosition when the module is imported", async () => {
    const getCurrentPosition = vi.fn();
    vi.stubGlobal("navigator", {
      geolocation: { getCurrentPosition },
    });

    await import("@/components/map/CitySuggestBanner");
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });
});
