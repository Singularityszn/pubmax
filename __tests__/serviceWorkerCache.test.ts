import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defined } from "@/__tests__/helpers/defined";
import { MAP_DOCUMENT_QUERY_KEYS } from "@/lib/mapDocumentTwin";

type Listener = (event: unknown) => void;

type FakeResponse = {
  ok: boolean;
  type: "cors" | "opaque";
  headers?: { get: (name: string) => string | null };
  json?: ReturnType<typeof vi.fn>;
  clone: ReturnType<typeof vi.fn>;
};

function workerHarness(input: {
  response?: FakeResponse;
  fetchError?: Error;
  cached?: FakeResponse | null;
  putError?: Error;
  openError?: Error;
  trimError?: Error;
  activeWorker?: string;
  cacheNames?: string[];
  workerPolicy?: string;
  workerVersion?: string;
}) {
  const listeners = new Map<string, Listener>();
  const put = vi.fn(async () => {
    if (input.putError) throw input.putError;
  });
  const cache = {
    match: vi.fn(async () => input.cached ?? null),
    put,
    keys: vi.fn(async () => {
      if (input.trimError) throw input.trimError;
      return [];
    }),
    delete: vi.fn(async () => true),
  };
  const fakeSelf = {
    location: {
      href:
        `https://pubmaxxing.com/sw.js?v=${input.workerVersion ?? "test"}&cache-policy=${input.workerPolicy ?? "plan-preview-safe-v2"}`,
      origin: "https://pubmaxxing.com",
    },
    registration: {
      active: input.activeWorker
        ? { scriptURL: input.activeWorker }
        : null,
      showNotification: vi.fn(async () => undefined),
    },
    skipWaiting: vi.fn(async () => undefined),
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => []),
      openWindow: vi.fn(async () => undefined),
    },
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, listener);
    },
  };
  const fakeCaches = {
    open: vi.fn(async () => {
      if (input.openError) throw input.openError;
      return cache;
    }),
    keys: vi.fn(async () => input.cacheNames ?? []),
    delete: vi.fn(async () => true),
  };
  const doFetch = vi.fn(async () => {
    if (input.fetchError) throw input.fetchError;
    return input.response;
  });
  const source = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");
  Function("self", "caches", "fetch", source)(fakeSelf, fakeCaches, doFetch);

  return { listeners, cache, put, doFetch, fakeCaches, fakeSelf };
}

function rolloutWorkerHarness(input: {
  entries: Record<string, Array<[string, Response]>>;
  rejectCurrentWrites?: boolean;
  rejectDeletes?: boolean;
  importError?: Error;
  response?: Response;
  pendingResponse?: Promise<Response>;
}) {
  const listeners = new Map<string, Listener>();
  const records = new Map<
    string,
    Map<string, { request: Request; response: Response }>
  >();
  for (const [name, entries] of Object.entries(input.entries)) {
    records.set(
      name,
      new Map(
        entries.map(([url, response]) => {
          const request = new Request(
            new URL(url, "https://pubmaxxing.com"),
          );
          return [request.url, { request, response }];
        }),
      ),
    );
  }
  const deletedCaches: string[] = [];
  const fakeCaches = {
    async open(name: string) {
      let entries = records.get(name);
      if (!entries) {
        entries = new Map();
        records.set(name, entries);
      }
      return {
        async match(request: RequestInfo, options?: CacheQueryOptions) {
          const url = new URL(
            typeof request === "string" ? request : request.url,
            "https://pubmaxxing.com",
          );
          if (!options?.ignoreSearch) return entries.get(url.href)?.response;
          for (const entry of entries.values()) {
            const candidate = new URL(entry.request.url);
            if (
              candidate.origin === url.origin &&
              candidate.pathname === url.pathname
            ) {
              return entry.response;
            }
          }
          return undefined;
        },
        async put(request: RequestInfo, response: Response) {
          if (
            input.rejectCurrentWrites &&
            name.endsWith("-target")
          ) {
            throw new DOMException(
              "Storage quota exceeded",
              "QuotaExceededError",
            );
          }
          const storedRequest = new Request(
            typeof request === "string"
              ? new URL(request, "https://pubmaxxing.com")
              : request,
          );
          entries.set(storedRequest.url, {
            request: storedRequest,
            response,
          });
        },
        async keys() {
          return [...entries.values()].map(({ request }) => request);
        },
        async delete(request: RequestInfo) {
          if (input.rejectDeletes) return false;
          const url = new URL(
            typeof request === "string" ? request : request.url,
            "https://pubmaxxing.com",
          );
          return entries.delete(url.href);
        },
      };
    },
    async keys() {
      return [...records.keys()];
    },
    async delete(name: string) {
      if (input.rejectDeletes) return false;
      deletedCaches.push(name);
      return records.delete(name);
    },
  };
  const fakeSelf = {
    caches: fakeCaches,
    location: {
      href:
        "https://pubmaxxing.com/sw.js?v=target&cache-policy=plan-preview-safe-v2",
      origin: "https://pubmaxxing.com",
    },
    registration: {
      active: {
        scriptURL: "https://pubmaxxing.com/sw.js?v=legacy-active",
      },
      navigationPreload: { enable: vi.fn(async () => undefined) },
      showNotification: vi.fn(async () => undefined),
    },
    skipWaiting: vi.fn(async () => undefined),
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => []),
      openWindow: vi.fn(async () => undefined),
    },
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, listener);
    },
  };
  const doFetch = vi.fn(async () => {
    if (input.pendingResponse) return input.pendingResponse;
    if (input.response) return input.response;
    throw new TypeError("network unavailable");
  });
  const source = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");
  const importScripts = vi.fn(() => {
    if (input.importError) throw input.importError;
    const planCacheSource = readFileSync(
      join(process.cwd(), "public", "sw-plan-cache.js"),
      "utf8",
    );
    Function("self", planCacheSource)(fakeSelf);
  });
  Function("self", "caches", "fetch", "importScripts", source)(
    fakeSelf,
    fakeCaches,
    doFetch,
    importScripts,
  );

  return {
    deletedCaches,
    doFetch,
    fakeCaches,
    fakeSelf,
    importScripts,
    listeners,
    records,
  };
}

function dispatchFetch(
  listener: Listener,
  request: Request,
  preloadResponse?: Promise<Response | undefined>,
): {
  response: Promise<unknown> | null;
  lifetime: Promise<unknown>[];
} {
  let response: Promise<unknown> | null = null;
  const lifetime: Promise<unknown>[] = [];
  listener({
    request,
    preloadResponse,
    respondWith(value: Promise<unknown>) {
      response = Promise.resolve(value);
    },
    waitUntil(value: Promise<unknown>) {
      lifetime.push(Promise.resolve(value));
    },
  });
  return { response, lifetime };
}

function dispatchLifecycle(listener: Listener): Promise<unknown>[] {
  const lifetime: Promise<unknown>[] = [];
  listener({
    waitUntil(value: Promise<unknown>) {
      lifetime.push(Promise.resolve(value));
    },
  });
  return lifetime;
}

function fakeResponse(type: FakeResponse["type"], ok = true, cacheControl?: string): FakeResponse {
  const clone = vi.fn();
  const response: FakeResponse = {
    ok,
    type,
    ...(cacheControl ? { headers: { get: () => cacheControl } } : {}),
    json: vi.fn(async () => ({ revision: "test", rows: [] })),
    clone,
  };
  clone.mockReturnValue(response);
  return response;
}

const TILE_URL = "https://tiles.openfreemap.org/planet/revision/11/1023/680.pbf";
const LONDON_VENUE_PACK_PATHS = ["/data/venues_slim.json", "/data/nearby_london_prices.json"];

describe("service worker map cache", () => {
  it("activates over a pre-fix worker without leaving it in control", async () => {
    const { fakeSelf, listeners } = workerHarness({
      activeWorker: "https://pubmaxxing.com/sw.js?v=legacy-active",
    });

    const lifetime = dispatchLifecycle(listeners.get("install")!);
    await expect(Promise.all(lifetime)).resolves.toBeDefined();

    expect(fakeSelf.skipWaiting).toHaveBeenCalledOnce();
  });

  it("activates over an explicitly marked pre-fix worker", async () => {
    const { fakeSelf, listeners } = workerHarness({
      activeWorker:
        "https://pubmaxxing.com/sw.js?v=legacy-active&cache-policy=cache-write-coupled-v1",
    });

    const lifetime = dispatchLifecycle(listeners.get("install")!);
    await expect(Promise.all(lifetime)).resolves.toBeDefined();

    expect(fakeSelf.skipWaiting).toHaveBeenCalledOnce();
  });

  it("still installs, and still takes over, when a full origin refuses its cache", async () => {
    // A worker whose install fails never activates, so a reader stuck on the
    // pre-fix worker under storage pressure would stay on it for good. The
    // shell precache is best-effort, and so is opening the cache it goes in.
    const { fakeSelf, listeners } = workerHarness({
      activeWorker: "https://pubmaxxing.com/sw.js?v=legacy-active",
      openError: new DOMException("Quota exceeded", "QuotaExceededError"),
    });

    const lifetime = dispatchLifecycle(listeners.get("install")!);
    await expect(Promise.all(lifetime)).resolves.toBeDefined();

    expect(fakeSelf.skipWaiting).toHaveBeenCalledOnce();
  });

  it("activates over the old write-safe worker that could cache private anchors", async () => {
    const { fakeSelf, listeners } = workerHarness({
      activeWorker:
        "https://pubmaxxing.com/sw.js?v=previous&cache-policy=write-safe-v1",
    });

    await Promise.all(dispatchLifecycle(listeners.get("install")!));

    expect(fakeSelf.skipWaiting).toHaveBeenCalledOnce();
  });

  it("keeps later privacy-safe updates on the normal waiting path", async () => {
    const { fakeSelf, listeners } = workerHarness({
      activeWorker:
        "https://pubmaxxing.com/sw.js?v=previous&cache-policy=plan-preview-safe-v2",
    });

    const lifetime = dispatchLifecycle(listeners.get("install")!);
    await expect(Promise.all(lifetime)).resolves.toBeDefined();

    expect(fakeSelf.skipWaiting).not.toHaveBeenCalled();
  });

  it("leaves UK ownership manifest refreshes to the network", () => {
    const { listeners, fakeCaches } = workerHarness({});
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/uk_base/manifest.json?v=test", { cache: "no-store" }),
    );
    expect(event.response).toBeNull();
    expect(fakeCaches.open).not.toHaveBeenCalled();
  });

  it("does not serve a cached manifest requested for another deployment revision", async () => {
    const manifest = {
      ok: true,
      type: "cors" as const,
      clone: vi.fn(),
      json: vi.fn(async () => ({ version: 2, shards: [] })),
    };
    manifest.clone.mockReturnValue(manifest);
    const { listeners } = workerHarness({ cached: manifest, fetchError: new Error("offline") });
    const request = new Request(
      "https://pubmaxxing.com/data/venues_slim.manifest.json?v=other-deploy",
    );
    const dispatched = dispatchFetch(listeners.get("fetch")!, request);

    const response = await dispatched.response;
    expect(response).toMatchObject({ status: 0, type: "error" });
  });

  it.each(LONDON_VENUE_PACK_PATHS)("does not serve a stale cached London pack at %s", async (path) => {
    const monolith = fakeResponse("cors");
    monolith.json?.mockResolvedValue({ revision: "previous", rows: [] });
    const { listeners } = workerHarness({
      cached: monolith,
      fetchError: new Error("offline"),
    });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(
        `https://pubmaxxing.com${path}?v=test`,
      ),
    );

    const response = await event.response;
    expect(response).toMatchObject({ status: 0, type: "error" });
  });

  it.each(LONDON_VENUE_PACK_PATHS)("does not let a previous worker serve %s to a new deployment", async (path) => {
    const monolith = fakeResponse("cors");
    monolith.json?.mockResolvedValue({ revision: "previous", rows: [] });
    const { listeners, put } = workerHarness({
      workerVersion: "previous",
      cached: monolith,
      fetchError: new Error("offline"),
    });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(`https://pubmaxxing.com${path}?v=target`),
    );

    const response = await event.response;
    expect(response).toMatchObject({ status: 0, type: "error" });
    await expect(Promise.all(event.lifetime)).resolves.toBeDefined();
    expect(put).not.toHaveBeenCalled();
  });

  it.each(LONDON_VENUE_PACK_PATHS)("serves a matching cached London pack at %s while offline", async (path) => {
    const monolith = fakeResponse("cors");
    monolith.json?.mockResolvedValue({ revision: "test", rows: [] });
    const { listeners } = workerHarness({
      cached: monolith,
      fetchError: new Error("offline"),
    });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(`https://pubmaxxing.com${path}?v=test`),
    );

    await expect(event.response).resolves.toBe(monolith);
  });

  it("does not serve a stale cached city monolith", async () => {
    const monolith = fakeResponse("cors");
    monolith.json?.mockResolvedValue({ revision: "previous", rows: [] });
    const { listeners } = workerHarness({
      cached: monolith,
      fetchError: new Error("offline"),
    });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(
        "https://pubmaxxing.com/data/cities/manchester/venues_slim.json?v=test",
      ),
    );

    const response = await event.response;
    expect(response).toMatchObject({ status: 0, type: "error" });
  });

  it.each(LONDON_VENUE_PACK_PATHS)("passes a stale network London pack at %s without caching it", async (path) => {
    // The page, not the worker, decides about a skewed pack (lib/slimShards.ts):
    // an error here left every worker-controlled visit with no pins at all.
    const monolith = fakeResponse("cors");
    monolith.json?.mockResolvedValue({ revision: "previous", rows: [] });
    const { listeners, put } = workerHarness({ response: monolith });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(`https://pubmaxxing.com${path}?v=test`),
    );

    await expect(event.response).resolves.toBe(monolith);
    await expect(Promise.all(event.lifetime)).resolves.toBeDefined();
    expect(put).not.toHaveBeenCalled();
  });

  it.each(LONDON_VENUE_PACK_PATHS)("returns and caches a current network London pack at %s", async (path) => {
    const monolith = fakeResponse("cors");
    monolith.json?.mockResolvedValue({ revision: "test", rows: [] });
    const { listeners, put } = workerHarness({ response: monolith });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(`https://pubmaxxing.com${path}?v=test`),
    );

    await expect(event.response).resolves.toBe(monolith);
    await expect(Promise.all(event.lifetime)).resolves.toBeDefined();
    expect(put).toHaveBeenCalledOnce();
  });

  it("returns a fresh manifest when deployment revisions differ", async () => {
    const manifest = {
      ok: true,
      type: "cors" as const,
      clone: vi.fn(),
      json: vi.fn(async () => ({ version: 2, revision: "other-deploy", shards: [] })),
    };
    manifest.clone.mockReturnValue(manifest);
    const { listeners } = workerHarness({ response: manifest });
    const request = new Request(
      "https://pubmaxxing.com/data/venues_slim.manifest.json?v=other-deploy",
    );
    const dispatched = dispatchFetch(listeners.get("fetch")!, request);

    const response = await dispatched.response;
    expect(response).toBe(manifest);
  });

  it("passes a network shard from another revision to the page without caching it", async () => {
    const shard = {
      ok: true,
      type: "cors" as const,
      clone: vi.fn(),
      json: vi.fn(async () => ({ revision: "stale-deploy", rows: [] })),
    };
    shard.clone.mockReturnValue(shard);
    const { listeners, put } = workerHarness({ response: shard });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/venues_slim.core.json?v=other-deploy"),
    );

    await expect(event.response).resolves.toBe(shard);
    await expect(Promise.all(event.lifetime)).resolves.toBeDefined();
    expect(put).not.toHaveBeenCalled();
  });

  it("passes a skewed network manifest to the page when no matching copy is cached", async () => {
    // Old worker and HTML, new packs: the page asks for its baked revision and
    // the server holds the next one. The page adopts it and reports the skew.
    const manifest = {
      ok: true,
      type: "cors" as const,
      clone: vi.fn(),
      json: vi.fn(async () => ({ version: 2, revision: "next-deploy", shards: [] })),
    };
    manifest.clone.mockReturnValue(manifest);
    const { listeners, put } = workerHarness({ response: manifest });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/venues_slim.manifest.json?v=test"),
    );

    await expect(event.response).resolves.toBe(manifest);
    await expect(Promise.all(event.lifetime)).resolves.toBeDefined();
    expect(put).not.toHaveBeenCalled();
  });

  it("still answers a malformed network venue manifest with an error", async () => {
    const manifest = {
      ok: true,
      type: "cors" as const,
      clone: vi.fn(),
      json: vi.fn(async () => ({ version: 2, revision: "next-deploy", shards: "broken" })),
    };
    manifest.clone.mockReturnValue(manifest);
    const { listeners, put } = workerHarness({ response: manifest });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/venues_slim.manifest.json?v=test"),
    );

    const response = await event.response;
    expect(response).toMatchObject({ status: 0, type: "error" });
    await expect(Promise.all(event.lifetime)).resolves.toBeDefined();
    expect(put).not.toHaveBeenCalled();
  });

  it("still answers a failed network venue shard with an error", async () => {
    const shard = {
      ok: false,
      type: "cors" as const,
      clone: vi.fn(),
      json: vi.fn(async () => ({ revision: "stale-deploy", rows: [] })),
    };
    shard.clone.mockReturnValue(shard);
    const { listeners } = workerHarness({ response: shard });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/venues_slim.core.json?v=test"),
    );

    const response = await event.response;
    expect(response).toMatchObject({ status: 0, type: "error" });
  });

  it.each(["/data/venues_slim.core.json", "/data/nearby_london_prices.json"])("does not serve an unversioned cached venue pack at %s", async (path) => {
    const shard = {
      ok: true,
      type: "cors" as const,
      clone: vi.fn(),
      json: vi.fn(async () => ({ revision: "test", rows: [] })),
    };
    shard.clone.mockReturnValue(shard);
    const { listeners } = workerHarness({
      cached: shard,
      fetchError: new Error("offline"),
    });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(`https://pubmaxxing.com${path}`),
    );

    const response = await event.response;
    expect(response).toMatchObject({ status: 0, type: "error" });
  });

  it("serves a current-revision cached venue shard", async () => {
    const shard = {
      ok: true,
      type: "cors" as const,
      clone: vi.fn(),
      json: vi.fn(async () => ({ revision: "test", rows: [] })),
    };
    shard.clone.mockReturnValue(shard);
    const { listeners } = workerHarness({
      cached: shard,
      fetchError: new Error("offline"),
    });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/venues_slim.core.json?v=test"),
    );

    await expect(event.response).resolves.toBe(shard);
  });

  it.each(["/data/venues_slim.core.json", "/data/nearby_london_prices.json"])("serves an unversioned cached venue pack at %s for local builds", async (path) => {
    const shard = {
      ok: true,
      type: "cors" as const,
      clone: vi.fn(),
      json: vi.fn(async () => ({ revision: "local", rows: [] })),
    };
    shard.clone.mockReturnValue(shard);
    const { listeners } = workerHarness({
      workerVersion: "local",
      cached: shard,
      fetchError: new Error("offline"),
    });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(`https://pubmaxxing.com${path}`),
    );

    await expect(event.response).resolves.toBe(shard);
  });

  it("does not serve a prior-revision cached venue shard", async () => {
    const shard = {
      ok: true,
      type: "cors" as const,
      clone: vi.fn(),
      json: vi.fn(async () => ({ revision: "previous", rows: [] })),
    };
    shard.clone.mockReturnValue(shard);
    const { listeners } = workerHarness({
      cached: shard,
      fetchError: new Error("offline"),
    });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/venues_slim.core.json?v=test"),
    );

    const response = await event.response;
    expect(response).toMatchObject({ status: 0, type: "error" });
  });

  it("does not force takeover for future privacy-safe policy changes", async () => {
    const { fakeSelf, listeners } = workerHarness({
      activeWorker:
        "https://pubmaxxing.com/sw.js?v=previous&cache-policy=plan-preview-safe-v2",
      workerPolicy: "plan-preview-safe-v3",
    });

    const lifetime = dispatchLifecycle(listeners.get("install")!);
    await expect(Promise.all(lifetime)).resolves.toBeDefined();

    expect(fakeSelf.skipWaiting).not.toHaveBeenCalled();
  });

  it("keeps first installation on the normal activation path", async () => {
    const { fakeSelf, listeners } = workerHarness({});

    const lifetime = dispatchLifecycle(listeners.get("install")!);
    await expect(Promise.all(lifetime)).resolves.toBeDefined();

    expect(fakeSelf.skipWaiting).not.toHaveBeenCalled();
  });

  it("purges old tiles but preserves usable offline caches when migration writes fail", async () => {
    const shellResponse = new Response("offline map");
    const dataResponse = new Response("legacy data");
    const staticResponse = new Response("legacy static");
    const planResponse = new Response("legacy plan");
    const {
      deletedCaches,
      fakeCaches,
      fakeSelf,
      importScripts,
      listeners,
      records,
    } =
      rolloutWorkerHarness({
        rejectCurrentWrites: true,
        entries: {
          "pubmax-sw-shell-v2-legacy-active": [
            ["/map", shellResponse],
            ["/p/legacy-drop", new Response("legacy Pint Drop")],
          ],
          "pubmax-sw-data-legacy-active": [
            ["/data/venues_slim.core.json", dataResponse],
          ],
          "pubmax-sw-swr-legacy-active": [
            [TILE_URL, new Response("poisoned", { status: 503 })],
            ["/_next/static/chunks/legacy.js", staticResponse],
          ],
          "pubmax-sw-preview-plan-v2-legacy-active": [
            ["/plan/offline-night", planResponse],
            ["/p/legacy-drop", new Response("legacy Pint Drop")],
          ],
          "unrelated-cache": [["/unrelated", new Response("unrelated")]],
        },
      });

    const lifetime = dispatchLifecycle(listeners.get("activate")!);
    await expect(Promise.all(lifetime)).resolves.toBeDefined();

    expect(deletedCaches).toEqual([]);
    expect(
      records.get("pubmax-sw-swr-legacy-active")?.has(TILE_URL),
    ).toBe(false);
    expect(
      records
        .get("pubmax-sw-swr-legacy-active")
        ?.has("https://pubmaxxing.com/_next/static/chunks/legacy.js"),
    ).toBe(true);
    expect(records.has("pubmax-sw-shell-v2-legacy-active")).toBe(true);
    expect(records.get("pubmax-sw-shell-v2-legacy-active")
      ?.has("https://pubmaxxing.com/p/legacy-drop")).toBe(false);
    expect(records.has("pubmax-sw-data-legacy-active")).toBe(true);
    expect(records.has("pubmax-sw-preview-plan-v2-legacy-active")).toBe(true);
    expect(
      records.get("pubmax-sw-preview-plan-v2-legacy-active")
        ?.has("https://pubmaxxing.com/p/legacy-drop"),
    ).toBe(false);
    expect(records.has("unrelated-cache")).toBe(true);
    expect(fakeSelf.clients.claim).toHaveBeenCalledOnce();

    const navigation = dispatchFetch(
      listeners.get("fetch")!,
      {
        method: "GET",
        mode: "navigate",
        url: "https://pubmaxxing.com/map",
      } as Request,
    );
    await expect(navigation.response).resolves.toBe(shellResponse);
    expect(await fakeCaches.keys()).toContain(
      "pubmax-sw-shell-v2-legacy-active",
    );

    const planNavigation = dispatchFetch(
      listeners.get("fetch")!,
      {
        method: "GET",
        mode: "navigate",
        url: "https://pubmaxxing.com/plan/offline-night",
      } as Request,
    );
    await expect(planNavigation.response).resolves.toBe(planResponse);
    expect(importScripts).toHaveBeenCalledWith("/sw-plan-cache.js?v=target");
  });

  it.each([
    { importFails: false, rejectCurrentWrites: false },
    { importFails: false, rejectCurrentWrites: true },
    { importFails: true, rejectCurrentWrites: false },
    { importFails: true, rejectCurrentWrites: true },
  ])("preserves public offline pages and excludes private HTML with $importFails import failure and $rejectCurrentWrites write rejection", async ({ importFails, rejectCurrentWrites }) => {
    const origin = "https://pubmaxxing.com";
    const home = new Response("landing shell");
    const currentPlan = new Response("current public preview");
    const legacyPlan = new Response("legacy public preview");
    const shells: Array<[string, Response]> = [
      ["/", home],
      ["/map", new Response("map shell")],
      ["/tonight", new Response("tonight shell")],
      ["/offline.html", new Response("offline shell")],
    ];
    const offline = defined(shells[3])[1];
    const privatePaths = ["/p/drop1", "/plan/night1/recap"];
    const excluded: Array<[string, Response]> = [
      ...privatePaths.map((path): [string, Response] => [path, new Response("private HTML")]),
      ["https://foreign.example/plan/current", new Response("foreign HTML")],
    ];
    const { listeners, records, importScripts, fakeSelf } = rolloutWorkerHarness({
      rejectCurrentWrites,
      importError: importFails ? new Error("helper unavailable") : undefined,
      entries: {
        "pubmax-sw-preview-plan-v2-target": [["/plan/current?old=1", currentPlan], ...excluded],
        "pubmax-sw-preview-plan-v2-legacy-active": [["/plan/legacy?old=1", legacyPlan], ...excluded],
        "pubmax-sw-shell-v2-target": [defined(shells[0]), ...excluded],
        "pubmax-sw-shell-v2-legacy-active": [...shells.slice(1), ...excluded],
      },
    });
    expect(importScripts).toHaveBeenCalledOnce();
    if (importFails) expect(importScripts).toHaveReturnedTimes(0);

    for (const phase of ["before activation", "after activation"]) {
      if (phase === "after activation") {
        await Promise.all(dispatchLifecycle(listeners.get("activate")!));
        expect(fakeSelf.clients.claim).toHaveBeenCalledOnce();
      }
      for (const [path, expected] of [
        ["/plan/current?new=2", currentPlan],
        ["/plan/legacy?new=2", legacyPlan],
        ...shells,
        ...privatePaths.map((path): [string, Response] => [path, offline]),
        ["https://foreign.example/plan/current", offline],
        ["/plan/never-cached", offline],
      ] as Array<[string, Response]>) {
        const navigation = dispatchFetch(listeners.get("fetch")!, {
          method: "GET",
          mode: "navigate",
          url: new URL(path, origin).href,
        } as Request);
        expect(await navigation.response, `${phase}: ${path}`).toBe(expected);
      }
    }

    expect([...records.get("pubmax-sw-preview-plan-v2-target")!.keys()]).toEqual([
      `${origin}/plan/current?old=1`,
      ...(rejectCurrentWrites ? [] : [`${origin}/plan/legacy?old=1`]),
    ]);
    expect([...(records.get("pubmax-sw-preview-plan-v2-legacy-active")?.keys() ?? [])]).toEqual(
      rejectCurrentWrites ? [`${origin}/plan/legacy?old=1`] : [],
    );
    expect([...records.get("pubmax-sw-shell-v2-target")!.keys()]).toEqual(
      (rejectCurrentWrites ? shells.slice(0, 1) : shells).map(([path]) => `${origin}${path}`),
    );
    expect([...(records.get("pubmax-sw-shell-v2-legacy-active")?.keys() ?? [])]).toEqual(
      (rejectCurrentWrites ? shells.slice(1) : []).map(([path]) => `${origin}${path}`),
    );
  });

  it.each([
    { importFails: false, rejectCurrentWrites: false },
    { importFails: false, rejectCurrentWrites: true },
    { importFails: true, rejectCurrentWrites: false },
    { importFails: true, rejectCurrentWrites: true },
  ])("keeps navigation admission private with $importFails import failure and $rejectCurrentWrites write rejection", async ({ importFails, rejectCurrentWrites }) => {
    const live = new Response("live HTML");
    const { listeners, records } = rolloutWorkerHarness({
      entries: {},
      response: live,
      rejectCurrentWrites,
      importError: importFails ? new Error("helper unavailable") : undefined,
    });
    for (const path of ["/p/drop1", "/plan/night1/recap", "https://foreign.example/plan/night1"]) {
      const navigation = dispatchFetch(listeners.get("fetch")!, {
        method: "GET",
        mode: "navigate",
        url: new URL(path, "https://pubmaxxing.com").href,
      } as Request);
      expect(await navigation.response).toBe(live);
      await Promise.all(navigation.lifetime);
    }
    expect(records.size).toBe(0);

    const plan = dispatchFetch(listeners.get("fetch")!, {
      method: "GET",
      mode: "navigate",
      url: "https://pubmaxxing.com/plan/night1?first=1",
    } as Request);
    expect(await plan.response).toBe(live);
    await Promise.all(plan.lifetime);
    expect([...(records.get("pubmax-sw-preview-plan-v2-target")?.keys() ?? [])]).toEqual(
      importFails || rejectCurrentWrites ? [] : ["https://pubmaxxing.com/plan/night1"],
    );
  });

  it("purges Pint Drops and private plan subpages from current and legacy plan caches", async () => {
    const planResponse = new Response("offline plan preview");
    const { listeners, records } = rolloutWorkerHarness({
      entries: {
        "pubmax-sw-preview-plan-v2-target": [
          ["/p/current-drop", new Response("current Pint Drop")],
          ["/plan/current/recap", new Response("current private recap")],
        ],
        "pubmax-sw-preview-plan-v2-legacy-active": [
          ["/p/legacy-drop", new Response("legacy Pint Drop")],
          ["/plan/legacy/recap", new Response("legacy private recap")],
          ["/plan/offline-night", planResponse],
        ],
      },
    });

    await Promise.all(dispatchLifecycle(listeners.get("activate")!));

    const current = records.get("pubmax-sw-preview-plan-v2-target");
    expect([...current!.keys()]).toEqual([
      "https://pubmaxxing.com/plan/offline-night",
    ]);
    expect(
      [...(records.get("pubmax-sw-preview-plan-v2-legacy-active")?.keys() ?? [])]
        .some((url) => url.includes("/p/") || url.includes("/recap")),
    ).toBe(false);

    for (const path of ["/p/current-drop", "/p/legacy-drop", "/plan/legacy/recap"]) {
      const navigation = dispatchFetch(
        listeners.get("fetch")!,
        { method: "GET", mode: "navigate", url: `https://pubmaxxing.com${path}` } as Request,
      );
      expect((await navigation.response as Response).status).toBe(503);
    }
    const plan = dispatchFetch(
      listeners.get("fetch")!,
      { method: "GET", mode: "navigate", url: "https://pubmaxxing.com/plan/offline-night" } as Request,
    );
    expect(await plan.response).toBe(planResponse);
  });

  it("purges an invalid current plan-cache entry without a legacy cache", async () => {
    const { listeners, records } = rolloutWorkerHarness({
      entries: {
        "pubmax-sw-preview-plan-v2-target": [
          ["/p/old-drop", new Response("old Pint Drop")],
          ["/plan/offline-night", new Response("offline plan preview")],
        ],
      },
    });

    await Promise.all(dispatchLifecycle(listeners.get("activate")!));

    expect([...records.get("pubmax-sw-preview-plan-v2-target")!.keys()]).toEqual([
      "https://pubmaxxing.com/plan/offline-night",
    ]);
  });

  it("never serves a Pint Drop from a shell cache before activation", async () => {
    const { listeners } = rolloutWorkerHarness({
      entries: {
        "pubmax-sw-shell-v2-target": [
          ["/p/current-drop", new Response("cached Pint Drop")],
        ],
        "pubmax-sw-shell-v2-legacy-active": [
          ["/p/legacy-drop", new Response("old Pint Drop")],
        ],
      },
    });

    for (const path of ["/p/current-drop", "/p/legacy-drop"]) {
      const navigation = dispatchFetch(
        listeners.get("fetch")!,
        { method: "GET", mode: "navigate", url: `https://pubmaxxing.com${path}` } as Request,
      );
      expect((await navigation.response as Response).status).toBe(503);
    }
  });

  it("hands an offline native entry to the root ladder instead of the cached root", async () => {
    const home = new Response("offline home");
    const { listeners } = rolloutWorkerHarness({
      entries: { "pubmax-sw-shell-v2-target": [["/", home]] },
    });

    const entry = dispatchFetch(
      listeners.get("fetch")!,
      { method: "GET", mode: "navigate", url: "https://pubmaxxing.com/app-entry" } as Request,
    );
    const redirect = await entry.response as Response;
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe("https://pubmaxxing.com/");

    const root = dispatchFetch(
      listeners.get("fetch")!,
      { method: "GET", mode: "navigate", url: "https://pubmaxxing.com/" } as Request,
    );
    expect(await root.response).toBe(home);
  });

  it("does not admit a network Pint Drop into shell or plan caches", async () => {
    const pintDrop = new Response("live Pint Drop");
    const { listeners, records } = rolloutWorkerHarness({
      entries: {},
      response: pintDrop,
    });
    const navigation = dispatchFetch(
      listeners.get("fetch")!,
      { method: "GET", mode: "navigate", url: "https://pubmaxxing.com/p/live-drop" } as Request,
    );

    expect(await navigation.response).toBe(pintDrop);
    await Promise.all(navigation.lifetime);
    expect(records.get("pubmax-sw-shell-v2-target")?.size ?? 0).toBe(0);
    expect(records.get("pubmax-sw-preview-plan-v2-target")?.size ?? 0).toBe(0);
  });

  it("purges Pint Drops from current and legacy shell caches on activation", async () => {
    const mapResponse = new Response("offline map");
    const { listeners, records } = rolloutWorkerHarness({
      entries: {
        "pubmax-sw-shell-v2-target": [
          ["/p/current-drop", new Response("current Pint Drop")],
        ],
        "pubmax-sw-shell-v2-legacy-active": [
          ["/p/legacy-drop", new Response("legacy Pint Drop")],
          ["/map", mapResponse],
        ],
      },
    });

    await Promise.all(dispatchLifecycle(listeners.get("activate")!));

    expect([...records.get("pubmax-sw-shell-v2-target")!.keys()]).toEqual([
      "https://pubmaxxing.com/map",
    ]);
    expect(records.has("pubmax-sw-shell-v2-legacy-active")).toBe(false);

    const map = dispatchFetch(
      listeners.get("fetch")!,
      { method: "GET", mode: "navigate", url: "https://pubmaxxing.com/map" } as Request,
    );
    expect(await map.response).toBe(mapResponse);
  });

  it("migrates shell entries without promoting old stable data", async () => {
    const { deletedCaches, fakeSelf, listeners, records } =
      rolloutWorkerHarness({
        entries: {
          "pubmax-sw-shell-v2-legacy-active": [
            ["/map", new Response("offline map")],
          ],
          "pubmax-sw-data-legacy-active": [
            ["/data/venues_slim.core.json", new Response("legacy data")],
          ],
        },
      });

    const lifetime = dispatchLifecycle(listeners.get("activate")!);
    await expect(Promise.all(lifetime)).resolves.toBeDefined();

    expect(deletedCaches).toEqual(["pubmax-sw-shell-v2-legacy-active"]);
    expect(
      records
        .get("pubmax-sw-shell-v2-target")
        ?.has("https://pubmaxxing.com/map"),
    ).toBe(true);
    expect(
      records
        .get("pubmax-sw-data-target")
        ?.has("https://pubmaxxing.com/data/venues_slim.core.json"),
    ).toBe(false);
    expect(records.has("pubmax-sw-data-legacy-active")).toBe(true);
    expect(fakeSelf.clients.claim).toHaveBeenCalledOnce();
  });

  it("does not use old stable data after current cache and network miss", async () => {
    const oldData = new Response("legacy data");
    const { listeners, records } = rolloutWorkerHarness({
      entries: {
        "pubmax-sw-data-legacy-active": [
          ["/data/venues_slim.core.json", oldData],
        ],
      },
    });

    const activation = dispatchLifecycle(listeners.get("activate")!);
    await expect(Promise.all(activation)).resolves.toBeDefined();
    expect(
      records
        .get("pubmax-sw-data-target")
        ?.has("https://pubmaxxing.com/data/venues_slim.core.json"),
    ).toBe(false);

    const data = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/venues_slim.core.json"),
    );
    const response = (await data.response) as Response;
    expect(response.type).toBe("error");
    expect(response).not.toBe(oldData);
  });

  it("does not serve an incompatible venue manifest from an old cache", async () => {
    const legacyManifest = new Response(
      JSON.stringify({
        version: 1,
        shards: [{ url: "/data/venues_slim.borough.json" }],
      }),
      { headers: { "Content-Type": "application/json" } },
    );
    const { listeners } = rolloutWorkerHarness({
      entries: {
        "pubmax-sw-data-legacy-active": [
          ["/data/venues_slim.manifest.json", legacyManifest],
        ],
      },
    });

    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/venues_slim.manifest.json"),
    );
    const response = (await event.response) as Response;

    expect(response.type).toBe("error");
    expect(response.status).toBe(0);
  });

  it("prefers fresh network data over an old stable-data fallback", async () => {
    const oldData = new Response(JSON.stringify({ revision: "legacy", rows: [] }));
    const freshData = new Response(JSON.stringify({ revision: "target", rows: [] }));
    Object.defineProperty(freshData, "type", { value: "basic" });
    const { listeners, records } = rolloutWorkerHarness({
      response: freshData,
      entries: {
        "pubmax-sw-data-legacy-active": [
          ["/data/venues_slim.core.json", oldData],
        ],
      },
    });

    const activation = dispatchLifecycle(listeners.get("activate")!);
    await expect(Promise.all(activation)).resolves.toBeDefined();

    const data = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/venues_slim.core.json"),
    );
    await expect(data.response).resolves.toBe(freshData);
    await expect(Promise.all(data.lifetime)).resolves.toBeDefined();
    const stored = records
      .get("pubmax-sw-data-target")
      ?.get("https://pubmaxxing.com/data/venues_slim.core.json")
      ?.response;
    expect(await stored?.text()).toBe(JSON.stringify({ revision: "target", rows: [] }));
    expect(records.has("pubmax-sw-data-legacy-active")).toBe(false);
  });

  it("does not serve a poisoned OpenFreeMap entry retained in an old cache", async () => {
    const poisoned = new Response("poisoned", { status: 503 });
    const { listeners } = rolloutWorkerHarness({
      rejectCurrentWrites: true,
      entries: {
        "pubmax-sw-swr-legacy-active": [
          [TILE_URL, poisoned],
          ["/_next/static/chunks/legacy.js", new Response("legacy static")],
        ],
      },
    });

    const lifetime = dispatchLifecycle(listeners.get("activate")!);
    await expect(Promise.all(lifetime)).resolves.toBeDefined();

    const tile = dispatchFetch(
      listeners.get("fetch")!,
      new Request(TILE_URL, { mode: "cors" }),
    );
    const response = (await tile.response) as Response;
    expect(response.type).toBe("error");
    expect(response).not.toBe(poisoned);
  });

  it("returns a successful tile when Cache Storage rejects the write", async () => {
    const networkResponse = fakeResponse("cors");
    const { listeners, put } = workerHarness({
      response: networkResponse,
      putError: new DOMException("Storage quota exceeded", "QuotaExceededError"),
    });

    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(TILE_URL, { mode: "cors" }),
    );

    expect(event.response).not.toBeNull();
    await expect(event.response).resolves.toBe(networkResponse);
    expect(put).toHaveBeenCalledOnce();
  });

  it("does not cache a tile when its host forbids storage", async () => {
    const networkResponse = fakeResponse("cors", true, "no-store");
    const { listeners, put } = workerHarness({ response: networkResponse });
    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(TILE_URL, { mode: "cors" }),
    );

    await expect(event.response).resolves.toBe(networkResponse);
    await expect(Promise.all(event.lifetime)).resolves.toBeDefined();
    expect(put).not.toHaveBeenCalled();
  });

  it("returns successful static data when Cache Storage rejects the write", async () => {
    const networkResponse = fakeResponse("cors");
    const { listeners, put } = workerHarness({
      response: networkResponse,
      putError: new DOMException("Storage quota exceeded", "QuotaExceededError"),
    });

    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request("https://pubmaxxing.com/data/venues_slim.core.json"),
    );

    await expect(event.response).resolves.toBe(networkResponse);
    expect(put).toHaveBeenCalledOnce();
  });

  it("serves a cached immutable Next asset without a network request", async () => {
    const cached = fakeResponse("cors");
    const { listeners, doFetch } = workerHarness({ cached, response: fakeResponse("cors") });
    const event = dispatchFetch(listeners.get("fetch")!, new Request("https://pubmaxxing.com/_next/static/chunks/fake.js"));
    await expect(event.response).resolves.toBe(cached);
    expect(doFetch).not.toHaveBeenCalled();
  });

  it("does not scan the cache after every immutable Next asset write", async () => {
    const { listeners, cache } = workerHarness({ response: fakeResponse("cors") });
    for (const name of ["first", "second"]) {
      const event = dispatchFetch(listeners.get("fetch")!, new Request(`https://pubmaxxing.com/_next/static/chunks/${name}.js`));
      await event.response;
      await Promise.all(event.lifetime);
    }
    expect(cache.keys).toHaveBeenCalledTimes(1);
  });

  it("returns a successful tile when cache trimming rejects", async () => {
    const networkResponse = fakeResponse("cors");
    const { listeners } = workerHarness({
      response: networkResponse,
      trimError: new DOMException("Cache read failed", "InvalidStateError"),
    });

    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(TILE_URL, { mode: "cors" }),
    );

    await expect(event.response).resolves.toBe(networkResponse);
    await expect(Promise.all(event.lifetime)).resolves.toEqual([undefined]);
  });

  it.each([
    "https://pubmaxxing.com/vendor/maplibre/6.16.0/maplibre-gl-worker.mjs",
    "https://pubmaxxing.com/map-icons/dark.png?v=8310af911d5c",
    "https://pubmaxxing.com/landing/map-opening/london-dark.webp?v=aff74aeabdd9",
  ])("answers the content-named map asset %s from its kept copy", async (url) => {
    const kept = fakeResponse("cors");
    const { listeners, doFetch } = workerHarness({
      cached: kept,
      response: fakeResponse("cors"),
    });

    const event = dispatchFetch(listeners.get("fetch")!, new Request(url));

    await expect(event.response).resolves.toBe(kept);
    expect(doFetch).toHaveBeenCalledOnce();
  });

  it.each([
    "https://pubmaxxing.com/vendor/maplibre/maplibre-gl-worker.mjs",
    "https://pubmaxxing.com/map-icons/dark.png",
    "https://pubmaxxing.com/landing/map-opening/london-dark.webp",
    "https://pubmaxxing.com/landing/hero-thames-1600.avif?v=1",
  ])("leaves the unversioned asset %s to the network", (url) => {
    const { listeners } = workerHarness({ response: fakeResponse("cors") });

    const event = dispatchFetch(listeners.get("fetch")!, new Request(url));

    expect(event.response).toBeNull();
  });

  it("intercepts cross-origin OpenFreeMap reads", () => {
    const { listeners } = workerHarness({ response: fakeResponse("cors") });

    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(TILE_URL, { mode: "cors" }),
    );

    expect(event.response).not.toBeNull();
  });

  it("passes an opaque network response through without caching it", async () => {
    const opaque = fakeResponse("opaque", false);
    const { listeners, put } = workerHarness({ response: opaque });

    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(TILE_URL, { mode: "no-cors" }),
    );

    await expect(event.response).resolves.toBe(opaque);
    expect(put).not.toHaveBeenCalled();
  });

  it("returns an error response only when network and cache both miss", async () => {
    const { listeners } = workerHarness({
      fetchError: new TypeError("network unavailable"),
    });

    const event = dispatchFetch(
      listeners.get("fetch")!,
      new Request(TILE_URL, { mode: "cors" }),
    );
    const response = (await event.response) as Response;

    expect(response.type).toBe("error");
    expect(response.status).toBe(0);
  });
});

describe("trusted Plan preview continuity", () => {
  it.each([
    { importFails: false, rejectCurrentWrites: false },
    { importFails: false, rejectCurrentWrites: true },
    { importFails: true, rejectCurrentWrites: false },
    { importFails: true, rejectCurrentWrites: true },
  ])("prefers trusted preview over unsafe old families with importFails=$importFails and rejectCurrentWrites=$rejectCurrentWrites", async ({ importFails, rejectCurrentWrites }) => {
    const unsafe = new Response("venue-private-old-plan-cache");
    const trusted = new Response("Public Plan preview: two stops at 19:00");
    const { listeners, records } = rolloutWorkerHarness({
      importError: importFails ? new Error("helper unavailable") : undefined,
      rejectCurrentWrites,
      rejectDeletes: true,
      entries: {
        "pubmax-sw-plan-target": [["/plan/shared?old=1", unsafe]],
        "pubmax-sw-plan-legacy-active": [["/plan/shared?old=1", unsafe]],
        "pubmax-sw-preview-plan-v2-previous": [["/plan/shared?trusted=1", trusted]],
        "pubmax-sw-shell-v2-target": [["/", new Response("Public landing shell")]],
      },
    });

    for (const activate of [false, true]) {
      if (activate) await Promise.all(dispatchLifecycle(listeners.get("activate")!));
      const navigation = dispatchFetch(listeners.get("fetch")!, {
        method: "GET",
        mode: "navigate",
        url: "https://pubmaxxing.com/plan/shared?account=B",
      } as Request);
      const response = (await navigation.response) as Response;
      expect(response).toBe(trusted);
      expect(await response.clone().text()).not.toContain("venue-private-old-plan-cache");
      expect(records.get("pubmax-sw-plan-target")?.has("https://pubmaxxing.com/plan/shared?old=1"))
        .toBe(true);
    }
  });
});

describe("old Plan navigation privacy", () => {
  const cases = [false, true].flatMap((importFails) =>
    [false, true].flatMap((rejectCurrentWrites) =>
      ["pubmax-sw-plan-target", "pubmax-sw-plan-legacy-active"].flatMap((oldCache) =>
        [false, true].map((activate) => ({ importFails, rejectCurrentWrites, oldCache, activate })),
      ),
    ),
  );

  it.each(cases)(
    "withholds $oldCache HTML offline with activate=$activate, importFails=$importFails, rejectCurrentWrites=$rejectCurrentWrites and failed deletion",
    async ({ oldCache, activate, importFails, rejectCurrentWrites }) => {
      const privateAnchor = "venue-private-old-plan-cache";
      const home = new Response("Public landing shell");
      // Synthetic inline Flight marker models the bytes leaked by the old page.
      // This checks real worker behavior, not Next serialization or account auth.
      const oldHtml = new Response(
        `<html><script>self.__next_f.push([1,'{"anchorVenueId":"${privateAnchor}"}'])</script></html>`,
        { headers: { "Content-Type": "text/html" } },
      );
      const { listeners, records } = rolloutWorkerHarness({
        importError: importFails ? new Error("helper unavailable") : undefined,
        rejectCurrentWrites,
        rejectDeletes: true,
        entries: {
          [oldCache]: [["/plan/private-night?old=1", oldHtml]],
          "pubmax-sw-shell-v2-target": [["/", home]],
        },
      });
      // Cache deletion is best-effort. Privacy must hold when old bytes remain.
      if (activate) await Promise.all(dispatchLifecycle(listeners.get("activate")!));
      expect(records.get(oldCache)?.has("https://pubmaxxing.com/plan/private-night?old=1"))
        .toBe(true);
      const navigation = dispatchFetch(listeners.get("fetch")!, {
        method: "GET",
        mode: "navigate",
        url: "https://pubmaxxing.com/plan/private-night?account=B",
      } as Request);
      const response = (await navigation.response) as Response;
      expect(await response.clone().text()).not.toContain(privateAnchor);
      expect(response.status).toBe(503);
    },
  );
});

describe("offline nearby navigation", () => {
  it.each([
    "/near",
    "/near?patch=soho&drink=guinness&locate=1",
  ])("shows the offline explanation for %s instead of a cached homepage", async (path) => {
    const home = new Response("Cached homepage");
    const offline = new Response(
      readFileSync(join(process.cwd(), "public", "offline.html"), "utf8"),
      { headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
    const { listeners } = rolloutWorkerHarness({
      entries: {
        "pubmax-sw-shell-v2-target": [["/", home], ["/offline.html", offline]],
      },
    });

    const navigation = dispatchFetch(listeners.get("fetch")!, {
      method: "GET",
      mode: "navigate",
      url: `https://pubmaxxing.com${path}`,
    } as Request);
    const response = await navigation.response as Response;

    expect(response).toBe(offline);
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.clone().text()).toContain("You're offline.");
    await Promise.all(navigation.lifetime);
  });

  it("returns an explicit 503 for /near when the offline document is missing despite a cached homepage", async () => {
    const home = new Response("Cached homepage without an offline document");
    const { listeners } = rolloutWorkerHarness({
      entries: {
        "pubmax-sw-shell-v2-target": [["/", home]],
      },
    });

    const navigation = dispatchFetch(listeners.get("fetch")!, {
      method: "GET",
      mode: "navigate",
      url: "https://pubmaxxing.com/near",
    } as Request);
    const response = await navigation.response as Response;

    expect(response.status).toBe(503);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("location")).toBeNull();
    expect(await response.clone().text()).toBe("You're offline and nothing is cached yet.");
    await Promise.all(navigation.lifetime);
  });

  it("returns the successful /near network response unchanged despite cached fallback documents", async () => {
    const live = new Response("Live nearby results", {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
    const { listeners } = rolloutWorkerHarness({
      response: live,
      entries: {
        "pubmax-sw-shell-v2-target": [
          ["/", new Response("Cached homepage")],
          ["/offline.html", new Response("Cached offline explanation")],
        ],
      },
    });

    const navigation = dispatchFetch(listeners.get("fetch")!, {
      method: "GET",
      mode: "navigate",
      url: "https://pubmaxxing.com/near",
    } as Request);
    const response = await navigation.response as Response;

    expect(response).toBe(live);
    expect(await response.clone().text()).toBe("Live nearby results");
    await Promise.all(navigation.lifetime);
  });
});

describe("stalled and preloaded navigations", () => {
  const TIMEOUT_MS = 4000;
  const NOW = Date.parse("2026-10-15T21:00:00Z");

  function shelvedShell(body: string, servedAgoMs: number, ageSeconds = 0) {
    return new Response(body, {
      headers: {
        date: new Date(NOW - servedAgoMs).toUTCString(),
        age: String(ageSeconds),
      },
    });
  }

  function stalledNetwork() {
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>((done) => {
      resolve = done;
    });
    return { pending, resolve };
  }

  function navigate(listener: Listener, path: string, preload?: Promise<Response | undefined>) {
    return dispatchFetch(
      listener,
      { method: "GET", mode: "navigate", url: `https://pubmaxxing.com${path}` } as Request,
      preload,
    );
  }

  async function settledWithin(promise: Promise<unknown>, ms: number) {
    let settled = false;
    void promise.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(ms);
    return settled;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("enables navigation preload when it activates", async () => {
    const { fakeSelf, listeners } = rolloutWorkerHarness({ entries: {} });
    await Promise.all(dispatchLifecycle(listeners.get("activate")!));
    expect(fakeSelf.registration.navigationPreload.enable).toHaveBeenCalledTimes(1);
  });

  it("answers a navigation from its preload response without a second fetch", async () => {
    const preloaded = new Response("preloaded map");
    const { doFetch, listeners, records } = rolloutWorkerHarness({ entries: {} });

    const navigation = navigate(listeners.get("fetch")!, "/map", Promise.resolve(preloaded));

    expect(await navigation.response).toBe(preloaded);
    expect(doFetch).not.toHaveBeenCalled();
    await Promise.all(navigation.lifetime);
    expect(records.get("pubmax-sw-shell-v2-target")?.has("https://pubmaxxing.com/map")).toBe(true);
  });

  it("falls back to fetch when no preload response is offered", async () => {
    const live = new Response("live map");
    const { doFetch, listeners } = rolloutWorkerHarness({ entries: {}, response: live });

    const navigation = navigate(listeners.get("fetch")!, "/map", Promise.resolve(undefined));

    expect(await navigation.response).toBe(live);
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it("serves a fresh shelved /tonight after the timeout and refreshes the shelf from the late answer", async () => {
    const shelf = shelvedShell("shelved tonight", 60_000, 60);
    const network = stalledNetwork();
    const { listeners, records } = rolloutWorkerHarness({
      entries: { "pubmax-sw-shell-v2-target": [["/tonight", shelf]] },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/tonight");
    expect(await settledWithin(navigation.response!, TIMEOUT_MS - 1)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await navigation.response).toBe(shelf);

    const live = new Response("live tonight");
    network.resolve(live);
    await Promise.all(navigation.lifetime);
    const stored = records.get("pubmax-sw-shell-v2-target")?.get("https://pubmaxxing.com/tonight");
    expect(await stored?.response.text()).toBe("live tonight");
  });

  it("keeps waiting on the network when the shelved /tonight is older than its five-minute window", async () => {
    // Date four minutes ago plus a two-minute CDN Age: six minutes of price lag.
    const shelf = shelvedShell("old tonight", 4 * 60_000, 120);
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { "pubmax-sw-shell-v2-target": [["/tonight", shelf]] },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/tonight");
    expect(await settledWithin(navigation.response!, TIMEOUT_MS * 5)).toBe(false);

    const live = new Response("live tonight");
    network.resolve(live);
    expect(await navigation.response).toBe(live);
  });

  it("serves a shelved map shell within its hour after the timeout", async () => {
    const shelf = shelvedShell("shelved map", 50 * 60_000);
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { "pubmax-sw-shell-v2-target": [["/map", shelf]] },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/map");
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    expect(await navigation.response).toBe(shelf);
    network.resolve(new Response("live map"));
  });

  it("never answers early from a shelved shell with no readable Date", async () => {
    const shelf = new Response("undated home");
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { "pubmax-sw-shell-v2-target": [["/", shelf]] },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/");
    expect(await settledWithin(navigation.response!, TIMEOUT_MS * 5)).toBe(false);
    const live = new Response("live home");
    network.resolve(live);
    expect(await navigation.response).toBe(live);
  });

  it("does not time out navigations to pages it does not shelve", async () => {
    const home = shelvedShell("fresh home", 0);
    const network = stalledNetwork();
    const { listeners } = rolloutWorkerHarness({
      entries: { "pubmax-sw-shell-v2-target": [["/", home]] },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/pubs");
    expect(await settledWithin(navigation.response!, TIMEOUT_MS * 5)).toBe(false);
    const live = new Response("live pubs");
    network.resolve(live);
    expect(await navigation.response).toBe(live);
  });

  it("keeps the offline ladder when the preload fails outright", async () => {
    const home = new Response("offline home");
    const offline = new Response("offline explanation");
    const { doFetch, listeners } = rolloutWorkerHarness({
      entries: { "pubmax-sw-shell-v2-target": [["/", home], ["/offline.html", offline]] },
    });

    const navigation = navigate(
      listeners.get("fetch")!,
      "/pubs",
      Promise.reject(new TypeError("network unavailable")),
    );
    expect(await navigation.response).toBe(offline);
    expect(doFetch).not.toHaveBeenCalled();
  });
});

describe("map document twins", () => {
  const TIMEOUT_MS = 4000;
  const NOW = Date.parse("2026-10-28T21:00:00Z");
  const SHELL = "pubmax-sw-shell-v2-target";

  function dated(body: string) {
    return new Response(body, { headers: { date: new Date(NOW).toUTCString() } });
  }

  function navigate(listener: Listener, path: string) {
    return dispatchFetch(
      listener,
      { method: "GET", mode: "navigate", url: `https://pubmaxxing.com${path}` } as Request,
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives every key the server renders a twin for its own shelf entry", async () => {
    // lib/mapDocumentTwin.ts is the oracle: these keys change the document,
    // while ?sel= only moves the camera and shares the plain map shell.
    const { listeners, records } = rolloutWorkerHarness({
      entries: {},
      response: new Response("map document"),
    });

    for (const key of [...MAP_DOCUMENT_QUERY_KEYS, "sel"]) {
      const navigation = navigate(listeners.get("fetch")!, `/map?${key}=leeds`);
      await navigation.response;
      await Promise.all(navigation.lifetime);
    }

    expect([...defined(records.get(SHELL)).keys()].sort()).toEqual([
      "https://pubmaxxing.com/map",
      ...MAP_DOCUMENT_QUERY_KEYS.map((key) => `https://pubmaxxing.com/map?${key}=leeds`),
    ].sort());
  });

  it("shelves a town map under its exact query, never under the shared map shell", async () => {
    const { listeners, records } = rolloutWorkerHarness({
      entries: {},
      response: new Response("leeds map"),
    });

    const navigation = navigate(listeners.get("fetch")!, "/map?place=leeds");
    await navigation.response;
    await Promise.all(navigation.lifetime);

    expect([...defined(records.get(SHELL)).keys()]).toEqual([
      "https://pubmaxxing.com/map?place=leeds",
    ]);
  });

  it("never answers a stalled town map from the shared map shell", async () => {
    let resolve!: (response: Response) => void;
    const pending = new Promise<Response>((done) => {
      resolve = done;
    });
    const { listeners } = rolloutWorkerHarness({
      entries: { [SHELL]: [["/map", dated("london map")]] },
      pendingResponse: pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/map?place=leeds");
    let settled = false;
    void navigation.response!.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS * 5);
    expect(settled).toBe(false);

    const live = new Response("live leeds map");
    resolve(live);
    expect(await navigation.response).toBe(live);
  });

  it("offline, reopens a town map only from its own exact-query shelf", async () => {
    const london = dated("london map");
    const york = dated("york map");
    const home = dated("home");
    const { listeners } = rolloutWorkerHarness({
      entries: {
        [SHELL]: [["/map", london], ["/map?place=york", york], ["/", home]],
      },
    });
    const fetchListener = listeners.get("fetch")!;

    expect((await navigate(fetchListener, "/map?place=leeds").response as Response).status).toBe(503);
    expect(await navigate(fetchListener, "/map?place=york").response).toBe(york);
    expect(await navigate(fetchListener, "/map?sel=some-pub").response).toBe(london);
  });

  it("keeps only the most recent twenty town maps beside the shared map shell", async () => {
    const { listeners, records } = rolloutWorkerHarness({
      entries: { [SHELL]: [["/map", dated("london map")]] },
      response: new Response("town map"),
    });

    for (let town = 0; town < 21; town += 1) {
      const navigation = navigate(listeners.get("fetch")!, `/map?place=town-${town}`);
      await navigation.response;
      await Promise.all(navigation.lifetime);
    }

    const keys = [...defined(records.get(SHELL)).keys()];
    expect(keys).toContain("https://pubmaxxing.com/map");
    expect(keys).not.toContain("https://pubmaxxing.com/map?place=town-0");
    expect(keys).toContain("https://pubmaxxing.com/map?place=town-20");
    expect(keys.filter((key) => key.includes("?place="))).toHaveLength(20);
  });

  it("retires v1 shell caches that filed a town map under the plain map key", async () => {
    const leedsUnderMap = dated("leeds map filed as /map");
    const { deletedCaches, listeners, records } = rolloutWorkerHarness({
      entries: {
        "pubmax-sw-shell-legacy-active": [["/map", leedsUnderMap]],
        "pubmax-sw-shell-v2-previous": [["/offline.html", dated("offline")]],
      },
    });

    await Promise.all(dispatchLifecycle(listeners.get("activate")!));

    expect(deletedCaches).toContain("pubmax-sw-shell-legacy-active");
    expect(records.has("pubmax-sw-shell-legacy-active")).toBe(false);
    expect(records.get(SHELL)?.has("https://pubmaxxing.com/offline.html")).toBe(true);
    const offline = await navigate(listeners.get("fetch")!, "/map").response;
    expect(offline).not.toBe(leedsUnderMap);
  });
});
