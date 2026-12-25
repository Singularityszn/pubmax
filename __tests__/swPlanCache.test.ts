import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// public/sw-plan-cache.js is a plain SW module (no imports, attaches to `self`).
// We evaluate it in a sandbox with a fake `self` carrying a mock CacheStorage,
// so the real caching/eviction logic is exercised hermetically — no browser,
// no network. Same file, same code path that ships to the service worker.

type MockResponse = { ok: boolean; body: string; clone(): MockResponse };
function res(body: string, ok = true): MockResponse {
  return { ok, body, clone: () => res(body, ok) };
}

class MockCache {
  // [key, response] in insertion order == Cache semantics (put re-appends).
  private store: Array<[string, MockResponse]> = [];
  async put(key: string, response: MockResponse) {
    this.store = this.store.filter(([k]) => k !== key);
    this.store.push([key, response]);
  }
  async keys() {
    return this.store.map(([k]) => k);
  }
  async delete(key: string) {
    const before = this.store.length;
    this.store = this.store.filter(([k]) => k !== key);
    return before !== this.store.length;
  }
  async match(key: string) {
    const hit = this.store.find(([k]) => k === key);
    return hit ? hit[1] : undefined;
  }
}

type PlanCacheApi = {
  MAX_PLAN_ENTRIES: number;
  isPlanPath(pathname: string): boolean;
  planEvictionKeys(keys: string[], max: number): string[];
  trimPlanCache(name: string, max: number): Promise<void>;
  cachePlanNavigation(
    request: unknown,
    response: MockResponse,
    url: { pathname: string },
    name: string,
  ): Promise<void>;
};

function loadModule() {
  const src = readFileSync(
    join(process.cwd(), "public/sw-plan-cache.js"),
    "utf8",
  );
  const caches = {
    map: new Map<string, MockCache>(),
    open(name: string): Promise<MockCache> {
      let cache = this.map.get(name);
      if (!cache) {
        cache = new MockCache();
        this.map.set(name, cache);
      }
      return Promise.resolve(cache);
    },
  };
  const self: { caches: typeof caches; planCache?: PlanCacheApi } = { caches };
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  new Function("self", "module", "exports", src)(self, mod, mod.exports);
  return { planCache: self.planCache as PlanCacheApi, caches };
}

const NAME = "pubmax-sw-plan-test";

describe("sw-plan-cache: cache writes and eviction", () => {
  it("stores a successful plan navigation", async () => {
    const { planCache, caches } = loadModule();
    await planCache.cachePlanNavigation({}, res("<plan/>"), { pathname: "/plan/night1" }, NAME);
    const hit = await (await caches.open(NAME)).match("/plan/night1");
    expect(hit?.body).toBe("<plan/>");
  });

  it("never caches non-ok or non-plan responses", async () => {
    const { planCache, caches } = loadModule();
    await planCache.cachePlanNavigation({}, res("boom", false), { pathname: "/plan/bad" }, NAME);
    await planCache.cachePlanNavigation({}, res("home"), { pathname: "/" }, NAME);
    await planCache.cachePlanNavigation({}, res("<pint-drop/>"), { pathname: "/p/drop1" }, NAME);
    await planCache.cachePlanNavigation({}, res("<private-recap/>"), { pathname: "/plan/night1/recap" }, NAME);
    expect(await (await caches.open(NAME)).match("/plan/bad")).toBeUndefined();
    expect(await (await caches.open(NAME)).match("/")).toBeUndefined();
    expect(await (await caches.open(NAME)).match("/p/drop1")).toBeUndefined();
    expect(await (await caches.open(NAME)).match("/plan/night1/recap")).toBeUndefined();
  });
});
