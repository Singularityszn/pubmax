import { afterEach, expect, it, vi } from "vitest";

import { loadPoisFromPath, type Poi } from "@/lib/pois";

afterEach(() => vi.unstubAllGlobals());

const station: Poi = {
  id: "station-test",
  name: "Test station",
  category: "tube",
  coordinates: [-0.12, 51.52],
  rank: 1,
};

it("keeps city paths separate and skips cities without a POI layer", async () => {
  vi.stubGlobal("window", {});
  const other = { ...station, id: "other-station", name: "Other city station" };
  const fetch = vi.fn(async (path: string) => new Response(JSON.stringify([
    path === "/data/poi-city-a-test.json" ? station : other,
    { id: "invalid", coordinates: [null, null] },
  ])));
  vi.stubGlobal("fetch", fetch);

  expect(await Promise.all([
    loadPoisFromPath("/data/poi-city-a-test.json"),
    loadPoisFromPath("/data/poi-city-b-test.json"),
    loadPoisFromPath(null),
    loadPoisFromPath(undefined),
    loadPoisFromPath(""),
  ])).toEqual([[station], [other], [], [], []]);
  expect(fetch).toHaveBeenCalledTimes(2);
});
