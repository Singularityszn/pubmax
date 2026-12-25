// A FAILING /data PACK IS NOT A FAILING BASEMAP, AND IT MAY NOT SPEND ONE.
//
// `map.on("error")` hears both through one channel. Before this lane, an HTTP
// failure on `tube-lines` - our own `/data/tfl_lines.json`, which MapLibre
// fetches itself - landed a stamp in the tile-failure burst window and could
// therefore reach the verdict that spends the mount's ONE style reload. That
// reload rebuilds every source and re-asks for the same file, so a single 500
// could end with the basemap error card over a map whose basemap was fine.
// This is the policy that keeps the two apart. See lib/mapDataPackFailure.ts.

import { describe, expect, it } from "vitest";

import {
  INITIAL_DATA_PACK_SPEND,
  appDataPackSourceId,
  dataPackDegraded,
  spendDataPackFailure,
} from "@/lib/mapDataPackFailure";

describe("app data pack identity", () => {
  it("claims no basemap source and nothing malformed", () => {
    for (const other of ["openmaptiles", "carto", "pubs", "uk-base", "pois"]) {
      expect(appDataPackSourceId(other)).toBeNull();
    }
    expect(appDataPackSourceId(undefined)).toBeNull();
    expect(appDataPackSourceId(null)).toBeNull();
    expect(appDataPackSourceId(7)).toBeNull();
  });
});

describe("spending one pack failure", () => {
  it("retries once, then degrades, then stays quiet", () => {
    const first = spendDataPackFailure(INITIAL_DATA_PACK_SPEND, "tube-lines");
    expect(first.effect).toBe("retry");
    expect(dataPackDegraded(first.state, "tube-lines")).toBe(false);

    const second = spendDataPackFailure(first.state, "tube-lines");
    expect(second.effect).toBe("degrade");
    expect(dataPackDegraded(second.state, "tube-lines")).toBe(true);

    const third = spendDataPackFailure(second.state, "tube-lines");
    expect(third.effect).toBe("none");
    expect(third.state).toBe(second.state);

    const fourth = spendDataPackFailure(third.state, "tube-lines");
    expect(fourth.effect).toBe("none");
  });
});
