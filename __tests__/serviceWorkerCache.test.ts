import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defined } from "@/__tests__/helpers/defined";
import {
  dispatchFetch,
  dispatchLifecycle,
  type Listener,
  rolloutWorkerHarness,
} from "@/__tests__/helpers/serviceWorkerHarness";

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
        `https://pubmaxxing.com/sw.js?v=${input.workerVersion ?? "test"}&cache-policy=${input.workerPolicy ?? "price-files-v3"}`,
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
  const privateFiles = [
    "uk_prices/rows.json", "ie_prices/rows.json", "pint_prices_app_dataset.json", "spoonme/rows.json",
    "pint_index_snapshot.json", "pint_index/2026-11.json", "last_orders/london_prices.json",
    "price_history/london.json", "drink_price_updates/latest.json", "food_price_updates/latest.json",
  ];

  it.each(privateFiles)("never serves a previously stored price source at %s", async (file) => {
    const path = "/data/" + file + "?v=previous";
    const { listeners, doFetch } = rolloutWorkerHarness({
      entries: { "pubmax-sw-data-target": [[path, Response.json({ observations: [1] })]] },
    });
    const request = new Request("https://pubmaxxing.com" + path);
    const answer = (await dispatchFetch(listeners.get("fetch")!, request).response) as Response;
    expect(answer.status).toBe(404);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(await answer.text()).toBe("");
    expect(doFetch).not.toHaveBeenCalled();
  });

  it.each([false, true])("retires price sources and keeps map inputs with a failed deletion=%s", async (fail) => {
    const current = "pubmax-sw-data-target";
    const earlier = "pubmax-sw-data-old";
    const prefix = "https://pubmaxxing.com/data/";
    const hidden = prefix + "price_history/london.json?offline-area=1";
    const hours = prefix + "last_orders/london_hours.json";
    const cell = prefix + "venues_slim.core.json";
    const first = prefix + "pint_index_snapshot.json";
    const { listeners, records } = rolloutWorkerHarness({
      failDeleteUrl: fail ? first : undefined,
      entries: {
        "pubmax-sw-data-prices": [[first, Response.json([])], [hidden, Response.json([])]],
        [current]: [[first, Response.json([])], [hidden, Response.json([1])], [hours, Response.json([2])]],
        [earlier]: [[first, Response.json([])], [hidden, Response.json([3])], [cell, Response.json([4])]],
      },
    });
    await Promise.all(dispatchLifecycle(listeners.get("activate")!));
    expect(records.has("pubmax-sw-data-prices")).toBe(fail);
    expect(records.get(current)?.has(first)).toBe(fail);
    expect(records.get(earlier)?.has(first)).toBe(fail);
    expect(records.get(current)?.has(hidden)).toBe(false);
    expect(records.get(earlier)?.has(hidden)).toBe(false);
    expect(records.get(current)?.has(hours)).toBe(true);
    expect(records.get(earlier)?.has(cell)).toBe(true);
  });

  it("continues retiring price files when removing an emptied build fails", async () => {
    const earlier = "pubmax-sw-data-older";
    const newer = "pubmax-sw-data-newer";
    const hidden = "https://pubmaxxing.com/data/pint_index_snapshot.json";
    const cell = "https://pubmaxxing.com/data/venues_slim.core.json";
    const { listeners, records, fakeCaches } = rolloutWorkerHarness({
      entries: {
        [earlier]: [[hidden, Response.json([])], [cell, Response.json([1])]],
        [newer]: [[hidden, Response.json([])]],
      },
    });
    vi.spyOn(fakeCaches, "delete").mockRejectedValueOnce(new DOMException("Delete failed"));
    await Promise.all(dispatchLifecycle(listeners.get("activate")!));
    expect(records.get(newer)?.size).toBe(0);
    expect(records.get(earlier)?.has(hidden)).toBe(false);
    expect(records.get(earlier)?.has(cell)).toBe(true);
  });

  it("prevents a delayed v2 registration from replacing a waiting release after takeover", async () => {
    const current = "https://pubmaxxing.com/sw.js?v=current&cache-policy=price-files-v3";
    const { listeners, fakeSelf } = workerHarness({ workerPolicy: "plan-preview-safe-v2", activeWorker: current });
    Object.assign(fakeSelf.registration, { waiting: { scriptURL: current.replace("current", "next") } });
    await expect(Promise.all(dispatchLifecycle(listeners.get("install")!))).rejects.toThrow("obsolete");
    expect(fakeSelf.skipWaiting).not.toHaveBeenCalled();
  });

  it.each([
    ["plan-preview-safe-v2", 1],
    ["price-files-v3", 0],
  ] as const)("updates a %s session without stranding cached prices", async (activePolicy, calls) => {
    const { fakeSelf, listeners } = workerHarness({
      workerPolicy: "price-files-v3",
      activeWorker: `https://pubmaxxing.com/sw.js?v=previous&cache-policy=${activePolicy}`,
    });
    await Promise.all(dispatchLifecycle(listeners.get("install")!));
    expect(fakeSelf.skipWaiting).toHaveBeenCalledTimes(calls);
  });

  it("activates over the old write-safe worker that could cache private anchors", async () => {
    const { fakeSelf, listeners } = workerHarness({
      activeWorker:
        "https://pubmaxxing.com/sw.js?v=previous&cache-policy=write-safe-v1",
    });

    await Promise.all(dispatchLifecycle(listeners.get("install")!));

    expect(fakeSelf.skipWaiting).toHaveBeenCalledOnce();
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

  it("answers a hashed cell saved under another deploy without a round trip, and refuses one its hash does not name", async () => {
    const cell = (hash: string) => {
      const response = { ok: true, type: "cors" as const, clone: vi.fn(),
        json: vi.fn(async () => ({ revision: "previous", hash, rows: [] })) };
      response.clone.mockReturnValue(response);
      return response;
    };
    const url = "https://pubmaxxing.com/data/venues_slim.cell.51.500_-0.100.json?h=0123456789abcdef";
    const saved = cell("0123456789abcdef");
    const hit = workerHarness({ cached: saved, response: fakeResponse("cors") });
    await expect(dispatchFetch(hit.listeners.get("fetch")!, new Request(url)).response).resolves.toBe(saved);
    expect(hit.doFetch).not.toHaveBeenCalled();

    const served = cell("fedcba9876543210");
    const miss = workerHarness({ cached: cell("fedcba9876543210"), response: served });
    const event = dispatchFetch(miss.listeners.get("fetch")!, new Request(url));
    await expect(event.response).resolves.toBe(served);
    await Promise.all(event.lifetime);
    expect(miss.doFetch).toHaveBeenCalledOnce();
    expect(miss.put).not.toHaveBeenCalled();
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
    expect(importScripts).toHaveBeenCalledWith("/sw-plan-cache.js?v=target", "/sw-shelf.js?v=target", "/sw-crawl-pack.js?v=target");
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
      ["/offline.html", new Response("offline shell")],
    ];
    const offline = defined(shells[2])[1];
    const privatePaths = ["/tonight", "/p/drop1", "/plan/night1/recap"];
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

  it("serves a cached immutable Next asset without a network request", async () => {
    const cached = fakeResponse("cors");
    const { listeners, doFetch } = workerHarness({ cached, response: fakeResponse("cors") });
    const event = dispatchFetch(listeners.get("fetch")!, new Request("https://pubmaxxing.com/_next/static/chunks/fake.js"));
    await expect(event.response).resolves.toBe(cached);
    expect(doFetch).not.toHaveBeenCalled();
  });

  it.each([
    "https://pubmaxxing.com/vendor/maplibre/6.16.0/maplibre-gl-worker.mjs",
    "https://pubmaxxing.com/map-icons/dark.png?v=8310af911d5c",
    "https://pubmaxxing.com/landing/map-opening/london-dark.webp?v=aff74aeabdd9",
  ])("answers the content-named map asset %s from its kept copy", async (url) => {
    const kept = fakeResponse("cors");
    const { listeners, doFetch, put, cache } = workerHarness({
      cached: kept,
      response: fakeResponse("cors"),
    });

    const event = dispatchFetch(listeners.get("fetch")!, new Request(url));

    await expect(event.response).resolves.toBe(kept);
    await Promise.all(event.lifetime);
    expect(doFetch).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(cache.keys).not.toHaveBeenCalled();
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

describe("stalled and preloaded navigations", () => {
  const TIMEOUT_MS = 4000;
  const NOW = Date.parse("2026-10-15T21:00:00Z");

  function shelvedShell(body: string, savedAgoMs: number) {
    return new Response(body, {
      headers: { "x-pubmax-entry-saved": String(NOW - savedAgoMs) },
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

  it("does not shelve a private Tonight response", async () => {
    const live = new Response("signed out", { headers: { "Cache-Control": "private, no-store" } });
    const { listeners, records } = rolloutWorkerHarness({ entries: {}, response: live });
    const navigation = navigate(listeners.get("fetch")!, "/tonight");
    expect(await navigation.response).toBe(live);
    await Promise.all(navigation.lifetime);
    expect(records.get("pubmax-sw-shell-v2-target")?.has("https://pubmaxxing.com/tonight") ?? false).toBe(false);
  });

  it("does not serve an old Tonight shelf after a network stall", async () => {
    const shelf = shelvedShell("shelved tonight", 60_000);
    const network = stalledNetwork();
    const { listeners, records } = rolloutWorkerHarness({
      entries: { "pubmax-sw-shell-v2-target": [["/tonight", shelf]] },
      pendingResponse: network.pending,
    });

    const navigation = navigate(listeners.get("fetch")!, "/tonight");
    expect(await settledWithin(navigation.response!, TIMEOUT_MS * 5)).toBe(false);
    const live = new Response("live tonight");
    network.resolve(live);
    expect(await navigation.response).toBe(live);
    await Promise.all(navigation.lifetime);
    const stored = records.get("pubmax-sw-shell-v2-target")?.get("https://pubmaxxing.com/tonight");
    expect(await stored?.response.text()).toBe("shelved tonight");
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
});

describe("map document twins", () => {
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
