/**
 * Point-in-polygon borough lookup for Greater London.
 * Mirrors scripts/export_app_dataset_json.py against london_boroughs_simplified.json.
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { boroughNameForPoint, LONDON_BOROUGH_CLASSIFIER_VERSION } from "../../lib/londonBoroughPoint.mjs";

export { LONDON_BOROUGH_CLASSIFIER_VERSION };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const BOROUGH_PATH = join(ROOT, "data/london_boroughs_simplified.json");

let cachedIndex = null;

export function loadBoroughIndex() {
  if (cachedIndex) return cachedIndex;
  const data = JSON.parse(readFileSync(BOROUGH_PATH, "utf8"));
  cachedIndex = data;
  return cachedIndex;
}

export function boroughForPoint(lat, lng, index = loadBoroughIndex()) {
  return boroughNameForPoint(lat, lng, index) ?? "";
}

/** For bulk UK reads, test only boroughs whose outer bounds contain the point.
 * Keep feature order and leave edges, holes and islands to the exact classifier. */
export function boroughLookup(boundaries) {
  const boxes = boundaries.features.map((feature) => {
    const { type, coordinates } = feature.geometry;
    const polygons = type === "Polygon" ? [coordinates] : coordinates;
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const [outer] of polygons) {
      for (const [lng, lat] of outer) {
        west = Math.min(west, lng);
        east = Math.max(east, lng);
        south = Math.min(south, lat);
        north = Math.max(north, lat);
      }
    }
    return { west, east, south, north, boundary: { features: [feature] } };
  });
  return (lat, lng) => {
    for (const box of boxes) {
      if (lng < box.west || lng > box.east || lat < box.south || lat > box.north) continue;
      const name = boroughNameForPoint(lat, lng, box.boundary);
      if (name !== null) return name;
    }
    return null;
  };
}
