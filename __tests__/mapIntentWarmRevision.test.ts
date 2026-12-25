import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("warms the same city monolith URL that the city loader reads", async () => {
  vi.stubEnv("NEXT_PUBLIC_SW_VERSION", "intent-city-revision");
  vi.stubGlobal("window", {});
  const { warmMapIntentData, warmPathsForMapHref } = await import("@/lib/mapWarmup");
  const { loadSlimVenuesForCity } = await import("@/lib/venuesSlim");
  const cache = new Map<string, string>();
  const misses: string[] = [];
  const fetch = vi.fn(async (path: string) => {
    if (!cache.has(path)) {
      misses.push(path);
      cache.set(path, readFileSync(`public${path.split("?")[0]}`, "utf8"));
    }
    return new Response(cache.get(path));
  });
  vi.stubGlobal("fetch", fetch);
  warmMapIntentData({ fetch, navigator: {}, paths: warmPathsForMapHref("/map/manchester") });
  const warmedReads = misses.length;
  expect((await loadSlimVenuesForCity("manchester")).length).toBeGreaterThan(0);
  expect(misses.slice(warmedReads)).toEqual([]);
  expect(misses).toContain("/data/cities/manchester/venues_slim.json?v=intent-city-revision");
});
