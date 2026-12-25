import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearSurfaceCache,
  isSurfaceCacheable,
  loadSurfaceJson,
  readSurfaceSnapshot,
  surfaceCacheSize,
  SURFACE_CACHE_DENIED_PREFIXES,
  writeSurfaceSnapshot,
} from "@/lib/surfaceDataCache";
import { DEVICE_IDENTITY_CHANGED_EVENT } from "@/lib/deviceAccountIdentity";

// The client surface cache is what makes a returning tab paint its last answer
// instead of an empty frame. These are the rules that make holding an answer
// past a navigation safe: identity is never held (and a denied key throws, so a
// computed one cannot slip through either), an account boundary drops
// everything, an entry ages out, the server never keeps a store at all, and a
// failed revalidate never blanks a surface that already had real data on it.

beforeEach(() => {
  // The store is browser-only by design (see the module header). The suite runs
  // in Node, so give it the one browser thing it uses: an event target for the
  // device-identity announcement.
  vi.stubGlobal("window", new EventTarget());
});

afterEach(() => {
  clearSurfaceCache();
  vi.unstubAllGlobals();
});

describe("what the store may hold", () => {
  it("refuses every denied prefix, loudly rather than silently", () => {
    for (const prefix of SURFACE_CACHE_DENIED_PREFIXES) {
      const key = `${prefix}/whoever`;
      expect(isSurfaceCacheable(key)).toBe(false);
      expect(() => readSurfaceSnapshot(key)).toThrow(/refuses/);
      expect(() => writeSurfaceSnapshot(key, { a: 1 })).toThrow(/refuses/);
    }
  });

  it("refuses a denied key that was computed rather than written out", async () => {
    const segment = ["identity", "handle", "resolve"].join("/");
    await expect(
      loadSurfaceJson(`/api/${segment}?handle=karan`, {}, () => {}),
    ).rejects.toThrow(/refuses/);
  });

  it("names auth and identity in the denied set", () => {
    expect(SURFACE_CACHE_DENIED_PREFIXES).toContain("/api/auth");
    expect(SURFACE_CACHE_DENIED_PREFIXES).toContain("/api/identity");
    expect(SURFACE_CACHE_DENIED_PREFIXES).toContain("/api/admin");
    expect(SURFACE_CACHE_DENIED_PREFIXES).toContain("/api/price-impact");
  });
});

describe("the server keeps nothing", () => {
  it("never holds an answer when there is no window to hold it for", () => {
    vi.stubGlobal("window", undefined);
    writeSurfaceSnapshot("/api/profiles/karan", { profile: 1 });
    expect(surfaceCacheSize()).toBe(0);
    expect(readSurfaceSnapshot("/api/profiles/karan")).toBeUndefined();
  });
});

describe("the account boundary", () => {
  it("drops every held answer when the device identity changes", () => {
    writeSurfaceSnapshot("/api/profiles/karan?viewer=karan", { profile: 1 });
    writeSurfaceSnapshot("/api/pint-drops?author=karan", { drops: [] });
    expect(surfaceCacheSize()).toBe(2);
    window.dispatchEvent(new Event(DEVICE_IDENTITY_CHANGED_EVENT));
    expect(surfaceCacheSize()).toBe(0);
  });
});

describe("stale-while-revalidate", () => {
  it("keeps the snapshot after both transient attempts fail", async () => {
    writeSurfaceSnapshot("/api/crawls?author=karan", { count: 2 });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("busy", { status: 503 }));

    await expect(
      loadSurfaceJson("/api/crawls?author=karan", { fetchImpl }, () => {}),
    ).resolves.toBe("snapshot");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

type SessionStorageOptions = {
  setItem?: (key: string, value: string) => void;
  getItem?: (key: string) => string | null;
};

function makeSessionStorage(options: SessionStorageOptions = {}): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear() {
      values.clear();
    },
    getItem(key) {
      return options.getItem ? options.getItem(key) : values.get(key) ?? null;
    },
    key(index) {
      return Array.from(values.keys())[index] ?? null;
    },
    removeItem(key) {
      values.delete(key);
    },
    setItem(key, value) {
      if (options.setItem) {
        options.setItem(key, value);
        return;
      }
      values.set(key, value);
    },
  } as Storage;
}

function stubBrowserWithSessionStorage(sessionStorage: Storage): void {
  const browser = new EventTarget() as EventTarget & { sessionStorage: Storage };
  browser.sessionStorage = sessionStorage;
  vi.stubGlobal("window", browser);
}

async function importFreshSurfaceDataCache() {
  vi.resetModules();
  return import("@/lib/surfaceDataCache");
}

describe("persistent session snapshots", () => {
  it("keeps a private answer in memory without persisting it", async () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const key = "/api/messages?viewer=alice";

    writeSurfaceSnapshot(key, { body: "Private message" }, 1_000, { persist: false });

    expect(readSurfaceSnapshot(key, 10_000, 5_000)).toEqual({ body: "Private message" });
    expect(sessionStorage.length).toBe(0);
    const reloaded = await importFreshSurfaceDataCache();
    expect(reloaded.readSurfaceSnapshot(key, 10_000, 5_000)).toBeUndefined();
  });

  it.each([
    "/api/last-train?lat=51.514&lng=-0.131",
    "/api/whats-on?window=tonight&limit=60&near=51.514,-0.131",
    "/api/a-new-caller?around=51.514%2C-0.131",
  ])("keeps an answer for a reader's point out of tab storage and the disk cache: %s", async (key) => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const fresh = await importFreshSurfaceDataCache();
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ rows: [1] }));

    await fresh.loadSurfaceJson(key, { fetchImpl }, () => {});

    expect(sessionStorage.length).toBe(0);
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({ cache: "no-store" });
    // Moving between tabs in the app still reads the copy in memory.
    expect(fresh.readSurfaceSnapshot(key)).toEqual({ rows: [1] });
  });

  it("wipes persisted answers on an identity change", () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const key = "/api/profiles/karan?viewer=karan";

    writeSurfaceSnapshot(key, { profile: 1 });
    expect(sessionStorage.length).toBe(1);

    window.dispatchEvent(new Event(DEVICE_IDENTITY_CHANGED_EVENT));

    expect(sessionStorage.length).toBe(0);
    expect(surfaceCacheSize()).toBe(0);
  });
});

describe("private detached memory", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(10_000); });
  afterEach(() => { clearSurfaceCache(); vi.useRealTimers(); });

  it("cancels expiry work at an account boundary", () => {
    writeSurfaceSnapshot("private", 1, Date.now(), { persist: false });
    window.dispatchEvent(new Event(DEVICE_IDENTITY_CHANGED_EVENT));
    expect(surfaceCacheSize()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
