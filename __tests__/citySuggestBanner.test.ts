import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

function installWindow(session: Storage, local = makeMemoryStorage()): void {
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
    installWindow(makeMemoryStorage());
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
