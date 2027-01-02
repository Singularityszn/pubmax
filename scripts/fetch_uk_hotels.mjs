#!/usr/bin/env node
// Fetch the hotels, hostels and guest houses of the UK and Ireland from
// OpenStreetMap, so a visitor can type where they stay and see the closest pubs.
// Re-run with `npm run fetch:uk-hotels`.

import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { openDataSourceUrl } from "../lib/harvest/sourcePolicy.ts";
import { UK_AND_IRELAND_BOUNDS } from "../lib/pubMapBounds.mjs";
import { UK_HOTELS_FILE } from "../lib/ukHotelsFile.mjs";
import { fetchOverpass, INTER_CHUNK_DELAY_MS, QUERY_TIMEOUT_S, sleep, writeJsonAtomic } from "./lib/overpassClient.mjs";
import { HOTEL_KINDS, ukHotelRows } from "./lib/ukHotelRows.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_URL = openDataSourceUrl("osm-overpass-hotels", "/api/interpreter");
const LATITUDE_BANDS = [51.2, 52.2, 53.2, 54.2, 56];
/** The first read held 23,427. Far fewer is a broken read, not closed hotels. */
const MIN_HOTELS = 18_000;

const read = async (file) => JSON.parse(await readFile(path.join(ROOT, file), "utf8"));
const [nodes, stations] = await Promise.all([read("data/osm/uk/uk_place_nodes.json"), read("data/tfl_station_zones.json")]);
const places = [
  ...nodes.places.map(([name, lat, lng, kind]) => ({ name, lat, lng, kind })),
  ...stations.stations.map(({ name, lat, lng }) => ({ name, lat, lng, kind: "station" })),
];

const [[west, south], [east, north]] = UK_AND_IRELAND_BOUNDS;
const edges = [south, ...LATITUDE_BANDS, north];
const elements = new Map();
let observedAt = "";
for (let band = 0; band + 1 < edges.length; band += 1) {
  if (band > 0) await sleep(INTER_CHUNK_DELAY_MS);
  const box = `${edges[band]},${west},${edges[band + 1]},${east}`;
  const raw = await fetchOverpass(`[out:json][timeout:${QUERY_TIMEOUT_S}];nwr["tourism"~"^(${HOTEL_KINDS.join("|")})$"]["name"](${box});out tags center;`, { endpoint: SOURCE_URL.href });
  // A hotel on the edge of two bands arrives twice.
  for (const element of raw.elements) elements.set(`${element.type}${element.id}`, element);
  const stamp = String(raw.osm3s?.timestamp_osm_base ?? "");
  if (stamp > observedAt) observedAt = stamp;
  console.log(`${box}: ${raw.elements.length} hotels`);
}
const { brands, places: placeNames, hotels } = ukHotelRows([...elements.values()], places);
if (hotels.length < MIN_HOTELS) throw new Error(`Only ${hotels.length} hotels. The last list stays.`);
const head = {
  source: "OpenStreetMap Overpass",
  license: "ODbL 1.0",
  attribution: "© OpenStreetMap contributors, data licensed under the Open Database Licence (ODbL) 1.0, https://www.openstreetmap.org/copyright",
  basis: `OSM elements tagged tourism=${HOTEL_KINDS.join("|")} inside the map's own bounds (lib/pubMapBounds.mjs)`,
  generator: "scripts/fetch_uk_hotels.mjs",
  observedAt: observedAt || null,
  brands,
};
// One hotel per line, so a refresh reads as a diff.
await writeJsonAtomic(path.join(ROOT, UK_HOTELS_FILE), `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "places": ${JSON.stringify(placeNames)},\n  "hotels": [\n${hotels.map((row) => `    ${JSON.stringify(row)}`).join(",\n")}\n  ]\n}\n`);
console.log(`${hotels.length} of ${elements.size} hotels, observed ${observedAt}`);
