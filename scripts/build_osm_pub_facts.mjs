#!/usr/bin/env node
// Build the London OSM pub facts pack from the committed raw Overpass chunks.
//
// WHY: the Overpass responses hold the tags OSM states for each London pub. The
// pub normalizer keeps only the few a pin needs. This pack keeps the facts a
// pub sheet prints: opening hours, wheelchair access, live sport, outdoor
// seating, beer garden, real ale, dogs, the menu link, socials, and operator,
// brand and brewery. Each value is the verbatim tag (`readOsmPubFacts`).
//
// LICENCE: the pack is OSM-derived, so it is ODbL 1.0. It is its own file and
// holds nothing from another source, so the share-alike stays inside it. The
// venue routes join it at runtime by OSM id (lib/osmPubFacts.server.ts).
//
// DATES: each row carries `readOn`, the planet day of the chunk it came from,
// and the pack carries `extractedAt`, the oldest chunk stamp it covers. A
// mapper's own `check_date` rides on the row as a tag.
//
// FORMER OPERATORS: a brand or operator tag that names the operator a
// `price_superseded` price row says left the pub is left out, so the sheet
// never prints a chain the pub no longer belongs to.
//
// A London refresh can precede the next national snapshot. Save the two
// contact-stripped fetch:uk-pubs --chunk responses in data/osm/facts/london-raw/
// under the same filenames. Keep the UK raw files paired with their manifest.
// Rebuild offline after either source changes:
//   npm run build:osm-pub-facts

import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { OSM_PUB_FACTS_TRACING_INCLUDE } from "../lib/osmPubFactsFile.mjs";
import { isSupersededPriceRow } from "../lib/priceRowEligibility.mjs";
import { GREATER_LONDON_BBOX } from "./fetch_uk_osm_venues.mjs";
import { coveringStamp } from "./lib/coveringStamp.mjs";
import { haversineMeters } from "./lib/geo.mjs";
import { OSM_PUB_FACT_TAGS, readOsmPubFacts } from "./lib/osmPubNormalizer.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RAW_DIR = path.join(ROOT, "data", "osm", "uk", "raw");
const LONDON_RAW_DIR = path.join(ROOT, "data", "osm", "facts", "london-raw");
const OUT_PATH = path.join(ROOT, OSM_PUB_FACTS_TRACING_INCLUDE);
const DATASET_PATH = path.join(ROOT, "public", "data", "pint_prices_app_dataset.json");
const BUDGET_BYTES = 768 * 1024;

export const OSM_PUB_FACTS_LICENCE = {
  name: "ODbL-1.0",
  url: "https://opendatacommons.org/licenses/odbl/1-0/",
  attribution: "© OpenStreetMap contributors",
  copyrightUrl: "https://www.openstreetmap.org/copyright",
};

function inBbox(lat, lng, bbox) {
  const [south, west, north, east] = bbox;
  return lat >= south && lat <= north && lng >= west && lng <= east;
}

// A pub this close to the point of a superseded price row is that pub.
const FORMER_OPERATOR_METERS = 50;
const OPERATOR_FILLER_WORDS = new Set(["brewery", "company", "group", "holding", "limited", "pub", "tavern"]);

/**
 * The operator each `price_superseded` row says left its pub, at the pub's
 * point (lib/priceRowEligibility.mjs owns the marker).
 */
export function formerOperatorSites(datasetRows) {
  return datasetRows.flatMap((row) => {
    const lat = Number(row?.latitude);
    const lng = Number(row?.longitude);
    const operator = row?.price_superseded?.operator;
    return isSupersededPriceRow(row) && typeof operator === "string" && Number.isFinite(lat) && Number.isFinite(lng)
      ? [{ lat, lng, operator }]
      : [];
  });
}

function operatorWords(value) {
  return new Set(
    value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").split(" ")
      .map((word) => word.replace(/s$/, ""))
      .filter((word) => word.length >= 4 && !OPERATOR_FILLER_WORDS.has(word)),
  );
}

/**
 * The tags without a brand or operator that names an operator the price rows
 * say left this pub. OSM can keep a chain's tag for years after it sold a pub.
 */
function withoutFormerOperator(tags, lat, lng, formerOperators) {
  const departed = formerOperators
    .filter((site) => haversineMeters(lat, lng, site.lat, site.lng) <= FORMER_OPERATOR_METERS)
    .flatMap((site) => [...operatorWords(site.operator)]);
  if (departed.length === 0) return tags;
  const kept = { ...tags };
  for (const key of ["brand", "operator"]) {
    if (typeof kept[key] === "string" && [...operatorWords(kept[key])].some((word) => departed.includes(word))) delete kept[key];
  }
  return kept;
}

/**
 * The pack body for `chunks`, each `{ timestamp, elements }` as a raw Overpass
 * file holds them. Only `amenity=pub` elements inside `bbox` count. A pub two
 * chunks both hold (cells share edges) is kept once, from the first chunk.
 *
 * @param {ReadonlyArray<{ timestamp: unknown, elements: unknown[] }>} chunks
 * @param {readonly number[]} [bbox] south, west, north, east
 * @param {ReadonlyArray<{ lat: number, lng: number, operator: string }>} [formerOperators] see formerOperatorSites
 */
export function buildOsmPubFacts(chunks, bbox = GREATER_LONDON_BBOX, formerOperators = []) {
  const seen = new Set();
  const rows = [];
  const stamps = [];
  for (const chunk of chunks) {
    const readOn = typeof chunk.timestamp === "string" && /^\d{4}-\d{2}-\d{2}T/.test(chunk.timestamp)
      ? chunk.timestamp.slice(0, 10)
      : null;
    let contributed = false;
    for (const element of chunk.elements) {
      const tags = element?.tags;
      if (tags?.amenity !== "pub") continue;
      const lat = Number(element.lat ?? element.center?.lat);
      const lng = Number(element.lon ?? element.center?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inBbox(lat, lng, bbox)) continue;
      const osmId = `${element.type}/${element.id}`;
      if (seen.has(osmId)) continue;
      seen.add(osmId);
      const facts = readOsmPubFacts(withoutFormerOperator(tags, lat, lng, formerOperators));
      if (!facts) continue;
      // An undated chunk cannot date its facts, so it publishes none.
      if (!readOn) continue;
      rows.push({ osmId, readOn, ...facts });
      contributed = true;
    }
    if (contributed) stamps.push(chunk.timestamp);
  }
  rows.sort((a, b) => a.osmId.localeCompare(b.osmId));
  /** @type {Record<string, number>} */
  const fields = {};
  for (const [field] of OSM_PUB_FACT_TAGS) {
    fields[field] = rows.filter((row) => field in row).length;
  }
  return {
    version: 1,
    licence: OSM_PUB_FACTS_LICENCE,
    source: "Overpass amenity=pub chunks from data/osm/uk/raw and data/osm/facts/london-raw",
    bbox: [...bbox],
    extractedAt: coveringStamp(stamps),
    counts: { pubs: seen.size, withFacts: rows.length, fields },
    rows,
  };
}

async function readChunks() {
  const files = (await readdir(RAW_DIR))
    .filter((file) => file.startsWith("chunk_") && file.endsWith(".json"))
    .sort();
  const local = new Set(await readdir(LONDON_RAW_DIR));
  const chunks = [];
  for (const file of files) {
    let raw = JSON.parse(await readFile(path.join(RAW_DIR, file), "utf8"));
    if (local.has(file)) {
      const london = JSON.parse(await readFile(path.join(LONDON_RAW_DIR, file), "utf8"));
      const stamp = Date.parse(london?.osm3s?.timestamp_osm_base);
      if (!Number.isFinite(stamp) || !Array.isArray(london?.elements) || !london.elements.length) {
        throw new Error(`Invalid London Overpass chunk: ${file}`);
      }
      // Replace an entire cell so retired pubs cannot reappear from the older read.
      if (stamp > Date.parse(raw?.osm3s?.timestamp_osm_base)) raw = london;
    }
    if (!Array.isArray(raw?.elements)) continue;
    chunks.push({ timestamp: raw?.osm3s?.timestamp_osm_base ?? null, elements: raw.elements });
  }
  return chunks;
}

async function main() {
  const dataset = JSON.parse(await readFile(DATASET_PATH, "utf8"));
  const pack = buildOsmPubFacts(await readChunks(), GREATER_LONDON_BBOX, formerOperatorSites(dataset));
  if (!pack.extractedAt) throw new Error("OSM pub facts: no dated chunk holds a London pub fact.");
  const body = `${JSON.stringify(pack)}\n`;
  const bytes = Buffer.byteLength(body);
  if (bytes > BUDGET_BYTES) {
    throw new Error(`OSM pub facts pack is ${bytes} bytes, over the ${BUDGET_BYTES} budget.`);
  }
  await mkdir(path.dirname(OUT_PATH), { recursive: true });
  const tmp = `${OUT_PATH}.tmp`;
  await writeFile(tmp, body);
  await rename(tmp, OUT_PATH);
  console.log(
    `Wrote ${pack.counts.withFacts} of ${pack.counts.pubs} London pubs ` +
      `(${(bytes / 1024).toFixed(1)} KB) to ${path.relative(ROOT, OUT_PATH)}`,
  );
  console.log(`extractedAt ${pack.extractedAt}`);
  console.log(`fields ${JSON.stringify(pack.counts.fields)}`);
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
