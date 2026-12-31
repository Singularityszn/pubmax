#!/usr/bin/env node
// Cut the UK and Irish place names into the cells the map reads to name a view.
// Offline: the names come from the committed `npm run fetch:uk-places` snapshot.

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildUkPlaceNameCells } from "./lib/ukPlaceNameCells.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_DIR = path.join(ROOT, "public", "data", "uk_base", "names");
/** A phone reads one cell after a pan. */
const CELL_BUDGET_BYTES = 40 * 1024;

const read = async (file) => JSON.parse(await readFile(path.join(ROOT, file), "utf8"));
const [nodes, uk, ireland] = await Promise.all([
  read("data/osm/uk/uk_place_nodes.json"),
  read("data/osm/uk/uk_osm_pubs.json"),
  read("data/osm/ie/ie_osm_pubs.json"),
]);
const cells = buildUkPlaceNameCells(nodes.places, [...uk.pubs, ...ireland.pubs]);
for (const [name, cell] of [["Shrewsbury", "52.5_-3"], ["Dublin", "53_-6.5"], ["Belfast", "54.5_-6"]]) {
  if (!cells.get(cell)?.some((row) => row[0] === name)) throw new Error(`Place names have no ${name}`);
}
await rm(OUTPUT_DIR, { recursive: true, force: true });
await mkdir(OUTPUT_DIR, { recursive: true });
await Promise.all([...cells].map(([id, rows]) => {
  const body = `${JSON.stringify(rows)}\n`;
  if (Buffer.byteLength(body) > CELL_BUDGET_BYTES) throw new Error(`Place name cell ${id} is over its budget`);
  return writeFile(path.join(OUTPUT_DIR, `${id}.json`), body);
}));
await writeFile(path.join(OUTPUT_DIR, "index.json"), `${JSON.stringify({ cells: [...cells.keys()] })}\n`);
console.log(`UK place names → ${cells.size} cells`);
