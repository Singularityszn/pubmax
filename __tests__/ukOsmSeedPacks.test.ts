
import { describe, expect, it } from "vitest";

import { normalizeOsmPubElement } from "../scripts/lib/osmPubNormalizer.mjs";
import {
  CURATED_MATCH_RADIUS_M,
  UK_BBOX,
  buildCuratedIndex,
  matchCurated,
  type UkOsmPub,
} from "../scripts/lib/ukOsmSeed.mjs";
import { defined } from "@/__tests__/helpers/defined";

const [,,] = UK_BBOX;

function pubElement(overrides: Record<string, unknown> = {}) {
  return {
    type: "node",
    id: 1,
    lat: 51.5,
    lon: -0.1,
    tags: { amenity: "pub", name: "The Test Arms", ...(overrides.tags as object) },
    ...overrides,
  };
}

describe("curated overlap", () => {
  const london: UkOsmPub[] = [
    normalizeOsmPubElement(
      pubElement({
        id: 100,
        lat: 51.5162,
        lon: -0.132117,
        tags: { amenity: "pub", name: "Arnos Arms" },
      }),
    )!,
    normalizeOsmPubElement(
      pubElement({
        id: 101,
        lat: 55.9,
        lon: -3.2,
        tags: { amenity: "pub", name: "Brand New Bothy" },
      }),
    )!,
  ];

  it("matches curated London (which has no OSM ids) on normalized name within the radius", () => {
    const index = buildCuratedIndex([
      { source: "curated-london-slim", id: "venue-xjf3n0", name: "The Arnos Arms", lat: 51.5163, lng: -0.132117 },
    ]);
    const match = matchCurated(defined(london[0]), index);
    expect(match?.matchType).toBe("name-distance");
    expect(match?.id).toBe("venue-xjf3n0");
    expect(match?.distanceM).toBeLessThanOrEqual(CURATED_MATCH_RADIUS_M);
  });

  it("does not match the same name a town away", () => {
    const index = buildCuratedIndex([
      { source: "curated-london-slim", id: "venue-far", name: "Arnos Arms", lat: 51.7, lng: -0.132117 },
    ]);
    expect(matchCurated(defined(london[0]), index)).toBeNull();
  });
});
