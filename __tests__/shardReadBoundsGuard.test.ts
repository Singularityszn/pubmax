import { describe, expect, it } from "vitest";

import {
  boundsNameNowhere,
  shardsForBounds,
  type ShardManifest,
} from "../lib/slimShards";

/**
 * The read that asked for the whole city, pinned.
 *
 * `/map` fetched 331 same-origin requests before it was interactive, against a
 * ceiling of 160. 245 of them were London slim cells - the entire grid - and
 * 243 arrived inside one 250 ms burst, while the settled camera was an ordinary
 * zoom 12 city view.
 *
 * The cause is not the camera. MapLibre reports its own `maxBounds` as the
 * visible bounds until the camera settles, so a cold open briefly says it is
 * looking at the whole United Kingdom. `viewportNamesNowhere` cannot catch that:
 * it guards a viewport below the zoom a place needs, and UK bounds are a real
 * centre at a real zoom. So the read was taken literally, twice.
 */

/** The bounds MapLibre actually reported on a cold /map, to four decimals. */
const UK_WIDE_BOUNDS = {
  west: -7.9953707055061045,
  south: 49.7999999999991,
  east: 1.1953707055073153,
  north: 60.999999999999204,
};

/** The bounds the same run reported once the camera had settled on London. */
const LONDON_VIEWPORT_BOUNDS = {
  west: -0.15347396850603445,
  south: 51.474901836911414,
  east: -0.0865260314947136,
  north: 51.565053549084496,
};

describe("boundsNameNowhere", () => {
  it("refuses the country-wide bounds a cold map reports before it settles", () => {
    // The old behaviour read shards from exactly these bounds.
    expect(boundsNameNowhere(UK_WIDE_BOUNDS)).toBe(true);
  });

  it("admits the city viewport the same run settled on", () => {
    expect(boundsNameNowhere(LONDON_VIEWPORT_BOUNDS)).toBe(false);
  });
});

/** A grid manifest shaped like London's: many small cells over the city. */
function londonGridManifest(): ShardManifest {
  const shards = [];
  for (let latStep = 0; latStep < 16; latStep += 1) {
    for (let lngStep = 0; lngStep < 16; lngStep += 1) {
      const south = 51.3 + latStep * 0.025;
      const west = -0.5 + lngStep * 0.05;
      shards.push({
        id: `cell-${latStep}-${lngStep}`,
        core: false,
        url: `/data/venues_slim.cell.${south}_${west}.json`,
        count: 10,
        bbox: [west, south, west + 0.05, south + 0.025] as [
          number,
          number,
          number,
          number,
        ],
        partition: "grid" as const,
      });
    }
  }
  return {
    version: 1,
    shards,
    grid: { latStep: 0.025, lonStep: 0.05 },
  } as unknown as ShardManifest;
}

describe("what the unguarded read actually cost", () => {
  it("takes a small neighbourhood from the settled city viewport", () => {
    const manifest = londonGridManifest();
    const picked = shardsForBounds(manifest, LONDON_VIEWPORT_BOUNDS, 1, true);

    // The point of the fix: the same manifest, a real viewport, a fraction of
    // the cells.
    expect(picked.length).toBeLessThan(manifest.shards.length / 4);
  });
});
