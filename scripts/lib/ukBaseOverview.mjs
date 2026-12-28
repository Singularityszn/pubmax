import { readFileSync } from "node:fs";
import path from "node:path";

import { haversineMeters } from "../../lib/greatCircle.mjs";
import { isUkBaseListedPint } from "../../lib/ukBaseListedPrice.mjs";

const UK_BASE_OVERVIEW_VERSION = 1;
export const UK_BASE_OVERVIEW_BUDGET_BYTES = 32 * 1024;

/** A gazetteer entry farther than this does not name a pub's area. */
const AREA_NAME_MAX_METERS = 5_000;
const STREET_NAME = /\b(street|road|lane|avenue|close|drive|terrace|square|row|way)$/i;

/**
 * The gazetteer and closures the overview reads. Every closure on record counts, whatever
 * its age, so a rebuild on a later day gives the same file.
 * @param {string} root
 */
export function readUkBaseOverviewSources(root) {
  const read = (/** @type {string[]} */ ...parts) => JSON.parse(readFileSync(path.join(root, ...parts), "utf8"));
  const confirmed = read("data", "confirmed_pub_closures.json");
  const verified = read("data", "places_verification", "closed_pubs.json");
  return {
    places: read("public", "data", "uk_base", "places.json").places,
    closedIds: new Set([
      ...verified.osmRefs,
      ...verified.curatedVenueIds,
      ...confirmed.flatMap((/** @type {{ venueId: string, osmRef?: string }} */ row) => [row.venueId, row.osmRef]),
    ]),
  };
}

/** The town in the pub's own address, else the nearest town, else the pub's name. */
function areaNameFor(row, places) {
  const [, name, address, lat, lng] = row;
  const own = String(address).split(",").map((part) => part.trim())
    .findLast((part) => places.some((place) => place[0] === part));
  if (own) return own;
  let nearest = name;
  let nearestMeters = AREA_NAME_MAX_METERS;
  for (const place of places) {
    const meters = haversineMeters(lat, lng, place[1], place[2]);
    if (meters < nearestMeters) {
      nearest = place[0];
      nearestMeters = meters;
    }
  }
  return nearest;
}

/**
 * @param {{ urlPrefix: string, generatedFrom?: { count?: number } }} manifest
 * @param {Array<{ id: string, rows: unknown[], listedPints?: Record<string, unknown> }>} shards
 * @param {{ places: unknown[][], closedIds: ReadonlySet<string> }} sources
 */
export function buildUkBaseOverview(manifest, shards, sources) {
  const towns = sources.places.filter((place) => !STREET_NAME.test(String(place[0])));
  const cells = [];
  const pints = [];
  let count = 0;
  let unnamed = 0;
  let clubs = 0;
  for (const shard of [...shards].sort((a, b) => a.id.localeCompare(b.id))) {
    let rows = 0;
    let priced = 0;
    let lowestPence = Infinity;
    let representative;
    for (const row of shard.rows) {
      if (!Array.isArray(row) || !Number.isFinite(row[3]) || !Number.isFinite(row[4])) {
        throw new Error(`Shard ${shard.id} has a row with no position`);
      }
      // Overview bubbles, totals and prices cover pubs and bars only.
      if (row[6] === "club") {
        clubs += 1;
        continue;
      }
      if (row[1] === "") {
        unnamed += 1;
        continue;
      }
      representative ??= row;
      rows += 1;
      // Ireland uses EUR, and the overview bubble formatter prints pounds. Leave
      // its bubbles as counts until the bubble format carries a currency.
      if (Array.isArray(row) && row.slice(6).includes("ie")) continue;
      const pint = shard.listedPints?.[row[0]];
      if (!isUkBaseListedPint(pint) || sources.closedIds.has(row[0]) || sources.closedIds.has(row[5])) continue;
      priced += 1;
      if (pint[0] < lowestPence) {
        lowestPence = pint[0];
        representative = row;
      }
    }
    if (!representative) continue;
    cells.push([representative[3], representative[4], rows]);
    pints.push(priced > 0 ? [lowestPence, priced, areaNameFor(representative, towns)] : 0);
    count += rows;
  }
  const expected = manifest.generatedFrom?.count;
  if (typeof expected === "number" && expected - unnamed - clubs !== count) {
    throw new Error(`UK base overview counts ${count} named rows, ${clubs} clubs and ${unnamed} unnamed rows, the manifest states ${expected}`);
  }
  return {
    version: UK_BASE_OVERVIEW_VERSION,
    urlPrefix: manifest.urlPrefix,
    count,
    cells,
    pints,
  };
}
