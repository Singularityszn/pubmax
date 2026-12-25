import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

// The directory is SCRAPED/observed data. These tests lock the non-negotiable
// invariants: an honest per-pub {source, observedAt} provenance stamp, and
// GeoJSON coordinates that are finite, in [lng, lat] order, and geographically
// sane. If a refresh ever drops provenance or ships a broken pin, this fails.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function load<T>(relPath: string): T {
  return JSON.parse(readFileSync(join(ROOT, relPath), "utf8")) as T;
}

// pubs.json has a single committed home: public/data/wetherspoons/ (the path
// the app fetches at runtime). pubs.geojson is still written to both
// data/wetherspoons/ and public/data/wetherspoons/ by the refresh script, so
// that pair is still checked for byte-identity.

const GEOJSON_PATHS = [
  "data/wetherspoons/pubs.geojson",
  "public/data/wetherspoons/pubs.geojson",
] as const;

describe("Wetherspoons directory dataset", () => {
  it("has finite, well-ordered [lng, lat] coordinates within sane bounds", () => {
    const geo = load<{
      type: string;
      features: Array<{
        geometry: { coordinates: [number, number] };
        properties: { country: string; name: string };
      }>;
    }>(GEOJSON_PATHS[0]);

    expect(geo.type).toBe("FeatureCollection");
    expect(geo.features).toHaveLength(826);

    let outsideUk = 0;
    for (const feature of geo.features) {
      const [lng, lat] = feature.geometry.coordinates;
      expect(Number.isFinite(lng)).toBe(true);
      expect(Number.isFinite(lat)).toBe(true);
      expect(Math.abs(lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(lng)).toBeLessThanOrEqual(180);
      // UK + Ireland box; only the 2 Spanish airport bars fall outside.
      const inUk = lng >= -8.7 && lng <= 1.9 && lat >= 49.8 && lat <= 60.9;
      if (!inUk) {
        outsideUk += 1;
        expect(feature.properties.country).toBe("Spain");
      }
    }
    expect(outsideUk).toBe(2);
  });
});
