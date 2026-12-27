import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("warms the same manifest and core URLs that the city map's shard loader reads", async () => {
  vi.stubEnv("NEXT_PUBLIC_SW_VERSION", "intent-city-revision");
  vi.stubGlobal("window", {});
  const { warmMapIntentData, warmPathsForMapHref } = await import("@/lib/mapWarmup");
  const { createSlimShardLoader } = await import("@/lib/slimShards");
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
  const paths = warmPathsForMapHref("/map/manchester", { includeOverlays: false });
  warmMapIntentData({ fetch, navigator: {}, paths });
  const warmedReads = misses.length;
  const result = await createSlimShardLoader("manchester").initialResult({ west: -2.3, south: 53.4, east: -2.2, north: 53.5 });
  expect(result.rows.length).toBeGreaterThan(0);
  expect(misses.slice(warmedReads)).toEqual([]);
  expect(misses).toEqual([
    "/data/cities/manchester/venues_slim.manifest.json?v=intent-city-revision",
    "/data/cities/manchester/venues_slim.core.json?v=intent-city-revision",
  ]);
  expect(warmPathsForMapHref("/map/london")).toEqual(warmPathsForMapHref("/map"));
});
