#!/usr/bin/env node
// Build a compact index from the same pub snapshots as the map.
// Only the server reads this file. A phone receives its matches.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { mergeOsmTwins } from "./lib/ukBaseOsmTwins.mjs";
import { publishedOsmName } from "./lib/reviewedOsmNames.mjs";
import { birminghamMemberClubOsmIds } from "./lib/birminghamMemberClubs.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const UK_SOURCE = "data/osm/uk/uk_osm_pubs.json";
const UNNAMED_SOURCE = "data/osm/uk/uk_osm_unnamed_pubs.json";
const IE_SOURCE = "data/osm/ie/ie_osm_pubs.json";
const BIRMINGHAM_SOURCE = path.join(ROOT, "data", "cities", "birmingham", "osm_pubs.json");
const OUTPUT = path.join(ROOT, "data", "generated", "uk_pub_search.json");
/** Keep the compact server index within the existing function budget. */
const OUTPUT_BUDGET_BYTES = 3.25 * 1024 * 1024;

function osmRefToShort(osmId) {
  // "node/123" → "n123", "way/456" → "w456" (matches uk base id salting).
  if (typeof osmId !== "string") return "";
  if (osmId.startsWith("node/")) return `n${osmId.slice(5)}`;
  if (osmId.startsWith("way/")) return `w${osmId.slice(4)}`;
  if (osmId.startsWith("relation/")) return `r${osmId.slice(9)}`;
  return osmId.replace(/\//g, "");
}

function pubSearchRows(pubs) {
  const rows = [];
  for (const pub of pubs) {
    const name = publishedOsmName(pub);
    if (!name) continue;
    const lat = pub.lat;
    const lng = pub.lng;
    if (typeof lat !== "number" || !Number.isFinite(lat)) continue;
    if (typeof lng !== "number" || !Number.isFinite(lng)) continue;
    const osmRef = osmRefToShort(pub.osmId);
    if (!osmRef) continue;
    const address = typeof pub.address === "string" ? pub.address.trim() : "";
    rows.push([
      osmRef,
      name,
      address,
      Math.round(lat * 1e5) / 1e5,
      Math.round(lng * 1e5) / 1e5,
    ]);
  }
  return rows;
}

async function main() {
  const [raw, birmingham, ireland, unnamed] = await Promise.all([
    readFile(path.join(ROOT, UK_SOURCE), "utf8").then(JSON.parse),
    readFile(BIRMINGHAM_SOURCE, "utf8").then(JSON.parse),
    readFile(path.join(ROOT, IE_SOURCE), "utf8").then(JSON.parse),
    readFile(path.join(ROOT, UNNAMED_SOURCE), "utf8").then(JSON.parse),
  ]);
  const excludedOsmIds = birminghamMemberClubOsmIds(birmingham.pubs);
  const rows = pubSearchRows(raw.pubs.filter((pub) => !excludedOsmIds.has(pub.osmId)));
  // A pub OSM maps twice is one hit under the node the map draws.
  const { rows: mergedRows } = mergeOsmTwins(rows);
  // Match the map's separate unnamed layer. Only a reviewed name yields a search row.
  const hits = mergedRows.map((row) => row.slice(0, 5));
  hits.push(...pubSearchRows(unnamed.pubs.filter((pub) => pub.nameEvidence && !excludedOsmIds.has(pub.osmId))));
  if (hits.length < 10_000) {
    throw new Error(
      `UK pub search index only found ${hits.length} named pubs (expected ~38k)`,
    );
  }
  // The Irish map pack keeps its own refs and has no twin merge.
  const irish = pubSearchRows(ireland.pubs);
  if (!irish.length) throw new Error("Irish pub search index is empty");
  const count = hits.length + irish.length;
  const body = `${JSON.stringify({
    source: "OpenStreetMap",
    license: "ODbL-1.0",
    attribution: "https://www.openstreetmap.org/copyright",
    generatedFrom: UK_SOURCE,
    irelandGeneratedFrom: IE_SOURCE,
    fetchedAt: raw.fetchedAt ?? null,
    irelandExportedAt: ireland.exportedAt,
    count,
    // Both countries use [osmRef, name, address, lat, lng].
    pubs: hits,
    irelandPubs: irish,
  })}\n`;
  const bytes = Buffer.byteLength(body);
  if (bytes > OUTPUT_BUDGET_BYTES) {
    throw new Error(
      `UK pub search index is ${(bytes / 1024 / 1024).toFixed(2)} MB, over the ` +
        `${(OUTPUT_BUDGET_BYTES / 1024 / 1024).toFixed(2)} MB budget`,
    );
  }
  await mkdir(path.dirname(OUTPUT), { recursive: true });
  const temporaryPath = `${OUTPUT}.tmp`;
  await writeFile(temporaryPath, body);
  await rename(temporaryPath, OUTPUT);
  console.log(
    `UK and Ireland pub search → ${count} pubs, ${(bytes / 1024 / 1024).toFixed(2)} MB`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
