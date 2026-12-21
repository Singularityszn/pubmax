import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearSurfaceCache,
  DEFAULT_SURFACE_SNAPSHOT_MAX_AGE_MS,
  isSurfaceCacheable,
  loadSurfaceJson,
  SURFACE_REQUEST_GRACE_MS,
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

  it("holds the ordinary public reads a tab makes", () => {
    for (const key of [
      "/api/whats-on?window=tonight&limit=60",
      "/api/pint-drops?author=karan",
      "/api/profiles/karan?viewer=sam",
      "/api/crawls?author=karan",
    ]) {
      expect(isSurfaceCacheable(key)).toBe(true);
    }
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

describe("how long an answer stands", () => {
  it("does not renew an old window when only one row is updated", () => {
    writeSurfaceSnapshot("/api/messages?viewer=alice", { body: "Original" }, 1_000, { persist: false });
    writeSurfaceSnapshot("/api/messages?viewer=alice", { body: "Edited" }, 8_000, { persist: false, preserveAge: true });
    expect(readSurfaceSnapshot("/api/messages?viewer=alice", 10_000, 9_000)).toEqual({ body: "Edited" });
    expect(readSurfaceSnapshot("/api/messages?viewer=alice", 10_000, 11_001)).toBeUndefined();
  });

  it("returns a young entry and drops one past its age", () => {
    writeSurfaceSnapshot("/api/whats-on?x", { rows: 3 }, 1_000);
    expect(readSurfaceSnapshot("/api/whats-on?x", 10_000, 5_000)).toEqual({ rows: 3 });
    expect(readSurfaceSnapshot("/api/whats-on?x", 10_000, 20_000)).toBeUndefined();
    // The expired entry is dropped rather than left to be re-read.
    expect(surfaceCacheSize()).toBe(0);
  });

  it("has a default ceiling rather than an open one", () => {
    expect(DEFAULT_SURFACE_SNAPSHOT_MAX_AGE_MS).toBeGreaterThan(0);
    expect(Number.isFinite(DEFAULT_SURFACE_SNAPSHOT_MAX_AGE_MS)).toBe(true);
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
  it("applies the held answer first, then the network one", async () => {
    writeSurfaceSnapshot("/api/pint-drops?author=karan", { drops: ["held"] });
    const applied: Array<[unknown, string]> = [];
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ drops: ["fresh"] }), { status: 200 }),
    ) as unknown as typeof fetch;

    const outcome = await loadSurfaceJson<{ drops: string[] }>(
      "/api/pint-drops?author=karan",
      { fetchImpl },
      (value, source) => {
        applied.push([value, source]);
      },
    );

    expect(applied).toEqual([
      [{ drops: ["held"] }, "snapshot"],
      [{ drops: ["fresh"] }, "network"],
    ]);
    expect(outcome).toBe("network");
  });

  it("reports failure only when nothing was on screen", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;

    const cold = await loadSurfaceJson("/api/crawls?author=karan", { fetchImpl }, () => {});
    expect(cold).toBe("failed");

    writeSurfaceSnapshot("/api/crawls?author=karan", { count: 2 });
    const onUnavailable = vi.fn();
    const seeded = await loadSurfaceJson("/api/crawls?author=karan", { fetchImpl, onUnavailable }, () => {});
    expect(seeded).toBe("snapshot");
    expect(onUnavailable).toHaveBeenCalledOnce();
  });

  it("never applies an answer after the caller aborted", async () => {
    writeSurfaceSnapshot("/api/crawls?author=karan", { count: 2 });
    const controller = new AbortController();
    controller.abort();
    const applied: unknown[] = [];
    const fetchImpl = vi.fn(
      async () => new Response("{}", { status: 200 }),
    ) as unknown as typeof fetch;
    await loadSurfaceJson(
      "/api/crawls?author=karan",
      { fetchImpl, signal: controller.signal },
      (value) => {
        applied.push(value);
      },
    );
    expect(applied).toEqual([]);
  });

  it("does not hold a non-ok response", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("nope", { status: 500 }),
    ) as unknown as typeof fetch;
    await loadSurfaceJson("/api/crawls?author=karan", { fetchImpl }, () => {});
    expect(surfaceCacheSize()).toBe(0);
  });

  it("retries one transient response and applies only its good answer", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("busy", { status: 503 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ rows: [1] }), { status: 200 }),
      );
    const applied: Array<[unknown, string]> = [];

    await expect(
      loadSurfaceJson("/api/whats-on?window=tonight", { fetchImpl }, (value, source) => {
        applied.push([value, source]);
      }),
    ).resolves.toBe("network");

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(applied).toEqual([[{ rows: [1] }, "network"]]);
  });

  it("retries one transient network failure", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ count: 2 }), { status: 200 }));

    await expect(
      loadSurfaceJson("/api/crawls?author=karan", { fetchImpl }, () => {}),
    ).resolves.toBe("network");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does not retry a permanent response", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("no", { status: 404 }),
    );

    await expect(
      loadSurfaceJson("/api/crawls?author=karan", { fetchImpl }, () => {}),
    ).resolves.toBe("failed");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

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

  it("does not remember a response that the caller rejects", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: "unavailable" }), { status: 200 }),
    );

    await expect(
      loadSurfaceJson(
        "/api/whats-on?window=tonight",
        {
          fetchImpl,
          validate: (value: { error?: string }) => value.error === undefined,
        },
        () => {},
      ),
    ).resolves.toBe("failed");
    expect(surfaceCacheSize()).toBe(0);
  });

  it("lets a parsed error stay out of last-good memory", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: "unavailable" }), { status: 200 }),
    );

    await expect(
      loadSurfaceJson(
        "/api/whats-on?window=tonight",
        { fetchImpl },
        () => false,
      ),
    ).resolves.toBe("network");
    expect(surfaceCacheSize()).toBe(0);
  });

  it("does not spend the retry after the caller aborts during backoff", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("busy", { status: 503 }),
    );
    const pending = loadSurfaceJson(
      "/api/whats-on?window=tonight",
      { fetchImpl, signal: controller.signal },
      () => {},
    );
    setTimeout(() => controller.abort(), 5);

    await expect(pending).resolves.toBe("failed");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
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

  it("rehydrates a last-good answer after module state is reset", async () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const key = "/api/whats-on?window=tonight";

    writeSurfaceSnapshot(key, { rows: ["held"] }, 1_000);
    const reloaded = await importFreshSurfaceDataCache();

    expect(reloaded.surfaceCacheSize()).toBe(0);
    expect(reloaded.readSurfaceSnapshot(key, 10_000, 5_000)).toEqual({
      rows: ["held"],
    });
    expect(reloaded.surfaceCacheSize()).toBe(1);
  });

  it("never persists a denied-prefix answer", () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);

    expect(() => writeSurfaceSnapshot("/api/identity/onboarding", { complete: true })).toThrow(
      /refuses/,
    );
    expect(sessionStorage.length).toBe(0);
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

  it("wipes persisted answers when identity changes before the first cache read", async () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const { SURFACE_CACHE_NAMESPACE } = await importFreshSurfaceDataCache();
    const key = "/api/profiles/karan?viewer=karan";
    sessionStorage.setItem(
      `${SURFACE_CACHE_NAMESPACE}${key}`,
      JSON.stringify({ value: { profile: 1 }, storedAt: 1_000 }),
    );

    window.dispatchEvent(new Event(DEVICE_IDENTITY_CHANGED_EVENT));

    expect(sessionStorage.getItem(`${SURFACE_CACHE_NAMESPACE}${key}`)).toBeNull();
  });

  it("wipes persisted answers when a cross-tab storage event announces identity change", () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const key = "/api/profiles/karan?viewer=karan";

    writeSurfaceSnapshot(key, { profile: 1 });
    window.dispatchEvent(new Event("storage"));

    expect(sessionStorage.length).toBe(0);
    expect(surfaceCacheSize()).toBe(0);
  });

  it("prunes a corrupt persisted answer", async () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const { SURFACE_CACHE_NAMESPACE } = await importFreshSurfaceDataCache();
    const key = "/api/whats-on?window=tonight";
    sessionStorage.setItem(`${SURFACE_CACHE_NAMESPACE}${key}`, "not-json");

    const reloaded = await importFreshSurfaceDataCache();

    expect(reloaded.readSurfaceSnapshot(key)).toBeUndefined();
    expect(sessionStorage.getItem(`${SURFACE_CACHE_NAMESPACE}${key}`)).toBeNull();
  });

  it("keeps memory-only behaviour when sessionStorage quota rejects a write", async () => {
    const sessionStorage = makeSessionStorage({
      setItem: () => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      },
    });
    stubBrowserWithSessionStorage(sessionStorage);
    const key = "/api/whats-on?window=tonight";

    expect(() => writeSurfaceSnapshot(key, { rows: ["held"] }, 1_000)).not.toThrow();
    const reloaded = await importFreshSurfaceDataCache();

    expect(reloaded.readSurfaceSnapshot(key, 10_000, 5_000)).toBeUndefined();
  });

  it("prunes a persisted answer when maxAgeMs says it is stale", async () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const { SURFACE_CACHE_NAMESPACE } = await importFreshSurfaceDataCache();
    const key = "/api/whats-on?window=tonight";
    sessionStorage.setItem(
      `${SURFACE_CACHE_NAMESPACE}${key}`,
      JSON.stringify({ value: { rows: ["old"] }, storedAt: 1_000 }),
    );
    const reloaded = await importFreshSurfaceDataCache();

    expect(reloaded.readSurfaceSnapshot(key, 100, 1_101)).toBeUndefined();
    expect(sessionStorage.getItem(`${SURFACE_CACHE_NAMESPACE}${key}`)).toBeNull();
  });

  it("does not apply a persisted answer rejected by the caller validator", async () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const { SURFACE_CACHE_NAMESPACE, loadSurfaceJson: loadFreshSurfaceJson } =
      await importFreshSurfaceDataCache();
    const key = "/api/whats-on?window=tonight";
    sessionStorage.setItem(
      `${SURFACE_CACHE_NAMESPACE}${key}`,
      JSON.stringify({ value: { unexpected: true }, storedAt: Date.now() }),
    );
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ rows: ["fresh"] }), { status: 200 }),
    );
    const applied: Array<[unknown, string]> = [];

    await expect(
      loadFreshSurfaceJson(
        key,
        {
          fetchImpl,
          validate: (value: { rows?: unknown }) => Array.isArray(value.rows),
        },
        (value, source) => {
          applied.push([value, source]);
        },
      ),
    ).resolves.toBe("network");

    expect(applied).toEqual([[{ rows: ["fresh"] }, "network"]]);
    expect(sessionStorage.getItem(`${SURFACE_CACHE_NAMESPACE}${key}`)).toContain(
      '"rows":["fresh"]',
    );
  });

  it("prunes entries from older namespace versions", async () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const key = "/api/whats-on?window=tonight";
    sessionStorage.setItem(
      `pubmax.surface.v0:${key}`,
      JSON.stringify({ value: { rows: ["old"] }, storedAt: 1_000 }),
    );
    const reloaded = await importFreshSurfaceDataCache();

    expect(reloaded.readSurfaceSnapshot(key)).toBeUndefined();
    expect(sessionStorage.getItem(`pubmax.surface.v0:${key}`)).toBeNull();
  });

  it("skips oversized persistence while keeping the memory answer", async () => {
    const sessionStorage = makeSessionStorage();
    stubBrowserWithSessionStorage(sessionStorage);
    const key = "/api/whats-on?window=tonight";
    const value = { rows: ["x".repeat(300_000)] };

    writeSurfaceSnapshot(key, value);
    const reloaded = await importFreshSurfaceDataCache();

    expect(sessionStorage.length).toBe(0);
    expect(reloaded.readSurfaceSnapshot(key)).toBeUndefined();
  });
});

describe("a read the page already made", () => {
  const key = "/api/whats-on?window=tonight&limit=60";
  const answer = () =>
    vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ rows: [1] })));

  it("is not asked for again inside freshForMs, and is revalidated without it", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = answer();
      await loadSurfaceJson(key, { fetchImpl, freshForMs: 5_000 }, () => {});
      await expect(loadSurfaceJson(key, { fetchImpl, freshForMs: 5_000 }, () => {})).resolves.toBe("snapshot");
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      // Past the window a held answer is revalidated, as it always was.
      await vi.advanceTimersByTimeAsync(SURFACE_REQUEST_GRACE_MS + 1);
      await loadSurfaceJson(key, { fetchImpl }, () => {});
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a read nobody waits for on the wire for the grace window, and spends no retry on it", async () => {
    vi.useFakeTimers();
    try {
      const gone = new AbortController();
      let release: (response: Response) => void = () => {};
      const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
        () => new Promise<Response>((resolve) => { release = resolve; }),
      );
      const first = loadSurfaceJson(key, { fetchImpl, signal: gone.signal }, () => {});
      await vi.advanceTimersByTimeAsync(0);
      gone.abort();
      await first;
      // The next surface arrives inside the window and joins the same read.
      const applied: unknown[] = [];
      const second = loadSurfaceJson(key, { fetchImpl }, (body) => { applied.push(body); });
      await vi.advanceTimersByTimeAsync(SURFACE_REQUEST_GRACE_MS - 10);
      release(new Response(JSON.stringify({ rows: [2] })));
      await second;
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(applied).toEqual([{ rows: [2] }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands an answer that landed with nobody waiting to the next surface", async () => {
    vi.useFakeTimers();
    try {
      const gone = new AbortController();
      let release: (response: Response) => void = () => {};
      const fetchImpl = vi.fn<typeof fetch>().mockImplementation(
        () => new Promise<Response>((resolve) => { release = resolve; }),
      );
      const first = loadSurfaceJson(key, { fetchImpl, signal: gone.signal }, () => {
        throw new Error("a surface that left must not be applied");
      });
      await vi.advanceTimersByTimeAsync(0);
      // The surface leaves while the read is on the wire, and the read answers
      // after it has gone.
      gone.abort();
      await first;
      release(new Response(JSON.stringify({ rows: [3] })));
      await vi.advanceTimersByTimeAsync(10);

      const applied: unknown[] = [];
      await loadSurfaceJson(key, { fetchImpl }, (body) => { applied.push(body); });
      expect(applied).toEqual([{ rows: [3] }]);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      // Taken once: the next arrival after that asks the network.
      clearSurfaceCache();
      await vi.advanceTimersByTimeAsync(0);
      const again = loadSurfaceJson(key, { fetchImpl }, () => {});
      await vi.advanceTimersByTimeAsync(0);
      release(new Response(JSON.stringify({ rows: [4] })));
      await again;
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts a read nobody joined once the grace window has passed", async () => {
    vi.useFakeTimers();
    try {
      const gone = new AbortController();
      let seen: AbortSignal | undefined;
      const fetchImpl = vi.fn<typeof fetch>().mockImplementation((_input, init) => {
        seen = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      });
      const first = loadSurfaceJson(key, { fetchImpl, signal: gone.signal }, () => {});
      await vi.advanceTimersByTimeAsync(0);
      gone.abort();
      await first;
      expect(seen?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(SURFACE_REQUEST_GRACE_MS + 1);
      expect(seen?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is asked for again once it is older than freshForMs", async () => {
    const fetchImpl = answer();
    writeSurfaceSnapshot(key, { rows: [1] }, Date.now() - 6_000);
    await loadSurfaceJson(key, { fetchImpl, freshForMs: 5_000 }, () => {});
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each(Array.from({ length: 14 }, (_, ticks) => ticks))(
    "shares one read with a surface that starts %i ticks after the first, even as it settles",
    async (ticks) => {
      const fetchImpl = answer();
      const first = loadSurfaceJson(key, { fetchImpl, freshForMs: 5_000 }, () => {});
      for (let tick = 0; tick < ticks; tick += 1) await Promise.resolve();
      const second = loadSurfaceJson(key, { fetchImpl, freshForMs: 5_000 }, () => {});
      await Promise.all([first, second]);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    },
  );
});

describe("private detached memory", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(10_000); });
  afterEach(() => { clearSurfaceCache(); vi.useRealTimers(); });

  it("evicts untouched private bodies at the deadline but leaves public policy alone", () => {
    writeSurfaceSnapshot("public", { value: 1 });
    writeSurfaceSnapshot("private", { body: "private" }, Date.now(), { persist: false });
    vi.advanceTimersByTime(DEFAULT_SURFACE_SNAPSHOT_MAX_AGE_MS + 1);
    expect(surfaceCacheSize()).toBe(1);
    expect(readSurfaceSnapshot("public", Infinity)).toEqual({ value: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds private visits to twenty snapshots without evicting public answers", () => {
    writeSurfaceSnapshot("public", 1);
    for (let n = 0; n < 40; n++) writeSurfaceSnapshot(`private-${n}`, n, Date.now(), { persist: false });
    expect(surfaceCacheSize()).toBe(21);
    expect(readSurfaceSnapshot("private-0")).toBeUndefined();
    writeSurfaceSnapshot("private-0", 100, Date.now(), { persist: false, preserveAge: true });
    expect(readSurfaceSnapshot("private-0")).toBeUndefined();
    expect(readSurfaceSnapshot("private-39")).toBe(39);
    expect(readSurfaceSnapshot("public")).toBe(1);
  });

  it("does not resurrect expired or evicted rows through a partial update", () => {
    writeSurfaceSnapshot("private", 1, Date.now(), { persist: false });
    vi.advanceTimersByTime(DEFAULT_SURFACE_SNAPSHOT_MAX_AGE_MS - 1);
    writeSurfaceSnapshot("private", 2, Date.now(), { persist: false, preserveAge: true });
    vi.advanceTimersByTime(2);
    expect(surfaceCacheSize()).toBe(0);
    writeSurfaceSnapshot("private", 3, Date.now(), { persist: false, preserveAge: true });
    expect(surfaceCacheSize()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels expiry work at an account boundary", () => {
    writeSurfaceSnapshot("private", 1, Date.now(), { persist: false });
    window.dispatchEvent(new Event(DEVICE_IDENTITY_CHANGED_EVENT));
    expect(surfaceCacheSize()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
