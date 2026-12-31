#!/usr/bin/env node
// Fetch the OpenStreetMap place nodes that name each city, town, village and
// suburb of the UK and Ireland, for the name the map prints over a view.
//
// Why not public/data/uk_base/places.json: it is folded out of the addresses of
// pubs, so it misses a town whose pubs carry no locality tag, and it puts a post
// town in the middle of its postal district. King's Lynn, Skegness and Coleraine
// were unnamed at their own centres. A `place` node is what OSM keeps for this
// question. One request per band of latitude, no inference.
// Re-run with `npm run fetch:uk-places`, then `npm run build:uk-names`.

import path from "node:path";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { openDataSourceUrl } from "../lib/harvest/sourcePolicy.ts";
import { inPubMapBounds, UK_AND_IRELAND_BOUNDS } from "../lib/pubMapBounds.mjs";
import { displayUkPlaceName, isPublishableUkPlaceName } from "../lib/ukPlaceName.mjs";
import { fetchOverpass, INTER_CHUNK_DELAY_MS, QUERY_TIMEOUT_S, sleep } from "./lib/overpassClient.mjs";

const OUTPUT_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "osm", "uk", "uk_place_nodes.json");
const KINDS = ["city", "town", "village", "suburb"];
// The registry owns the host. An unregistered or refused source stops the run here.
const SOURCE_URL = openDataSourceUrl("osm-overpass-place-nodes", "/api/interpreter");
const LATITUDE_BANDS = [51.2, 52.2, 53.2, 54.2, 56];

function placeRow({ lat, lon, tags }) {
  // One bilingual sign, one name: the English one where OSM states it.
  const name = displayUkPlaceName(tags?.["name:en"] ?? tags?.name);
  if (!KINDS.includes(tags?.place) || !isPublishableUkPlaceName(name) || !inPubMapBounds(lat, lon)) return [];
  const people = Number.parseInt(String(tags.population ?? "").replace(/[ ,]/g, ""), 10);
  const row = [name, Number(lat.toFixed(4)), Number(lon.toFixed(4)), tags.place];
  return [people > 0 ? [...row, people] : row];
}

const [[west, south], [east, north]] = UK_AND_IRELAND_BOUNDS;
const edges = [south, ...LATITUDE_BANDS, north];
const places = [];
let observedAt = "";
for (let band = 0; band + 1 < edges.length; band += 1) {
  if (band > 0) await sleep(INTER_CHUNK_DELAY_MS);
  const box = `${edges[band]},${west},${edges[band + 1]},${east}`;
  const raw = await fetchOverpass(`[out:json][timeout:${QUERY_TIMEOUT_S}];node["place"~"^(${KINDS.join("|")})$"]["name"](${box});out body;`, { endpoint: SOURCE_URL.href });
  const kept = raw.elements.flatMap(placeRow);
  places.push(...kept);
  const stamp = String(raw.osm3s?.timestamp_osm_base ?? "");
  if (stamp > observedAt) observedAt = stamp;
  console.log(`${box}: ${kept.length} of ${raw.elements.length} places`);
}
// A node on the edge of two bands arrives twice.
const rows = [...new Map(places.map((row) => [row.slice(0, 4).join("\0"), row])).values()]
  .sort((a, b) => a[0].localeCompare(b[0], "en-GB") || a[1] - b[1] || a[2] - b[2]);
const head = {
  source: "OpenStreetMap Overpass",
  license: "ODbL 1.0",
  attribution: "© OpenStreetMap contributors, data licensed under the Open Database Licence (ODbL) 1.0, https://www.openstreetmap.org/copyright",
  basis: `OSM nodes tagged place=${KINDS.join("|")} inside the map's own bounds (lib/pubMapBounds.mjs)`,
  generator: "scripts/fetch_uk_place_nodes.mjs",
  observedAt: observedAt || null,
};
// One place per line, so a refresh reads as a diff.
await writeFile(OUTPUT_PATH, `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "places": [\n${rows.map((row) => `    ${JSON.stringify(row)}`).join(",\n")}\n  ]\n}\n`);
console.log(`${rows.length} places, observed ${observedAt}`);
