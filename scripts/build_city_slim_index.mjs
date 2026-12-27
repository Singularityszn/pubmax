#!/usr/bin/env node
// Build per-city slim venue indexes from OSM seed packs:
//   data/cities/{city}/osm_pubs.json
// → public/data/cities/{city}/venues_slim.json
//
// Venue shape matches London slim venues (lib/venuesSlim.ts) so the map can
// load city packs the same way. IDs are city-salted FNV-1a hashes so they
// never collide with London `venue-…` ids:
//   venue-{shortPrefix}-{fnv36}   e.g. venue-mcr-1ufn31x
//
// OSM supplies venue presence. The price bundle supplies recorded pint prices.
//
// Usage:
//   node scripts/build_city_slim_index.mjs --city=manchester
//   node scripts/build_city_slim_index.mjs
//
// Each city also gets an eager core shard and manifest beside the canonical
// venues_slim.json so the browser never probes a missing manifest before its
// first map paint.

import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";
import { comparablePint, isPintServingField, pintObservationTime } from "../lib/comparablePint.mjs";

import { CITIES } from "./fetch_city_osm_pubs.mjs";
import {
  computeBbox,
  CORE_FILE,
  buildShardPayload,
  DATA_REVISION,
  MANIFEST_FILE,
  SHARD_VERSION,
} from "./lib/slimShards.mjs";
import { cityVenueIdForPub as sharedCityVenueIdForPub } from "../lib/cityVenueId.mjs";
import { mergeCityVenueSources } from "./lib/parallelVenueDiscovery.mjs";
import {
  recordReviewedDuplicateCityVenueIdAliases,
  reviewedDuplicateCityVenueIds,
} from "./lib/cityVenueIdAliases.mjs";
import { indexUkBeerEstimates } from "./lib/ukEstimateProjection.mjs";
import { isBirminghamMembersClub } from "./lib/birminghamMemberClubs.mjs";
import { parsedBundleSlimHints, slimBundlePriceCoverage } from "./build_slim_index.mjs";

export { isBirminghamMembersClub } from "./lib/birminghamMemberClubs.mjs";

const { parseUkPriceBundleRows, bundlePricesForCategory } = await tsImport("../lib/ukPriceBundle.ts", import.meta.url);
const { expandUkPriceBundleRows } = await tsImport("../lib/ukPriceBundleStorage.ts", import.meta.url);
const { stableVenueIdFromKey, venueCoordsGroupingKey } = await tsImport("../lib/venues.ts", import.meta.url);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  let city = null;
  for (const arg of argv) {
    if (arg.startsWith("--city=")) city = arg.slice("--city=".length).trim().toLowerCase();
  }
  return { city };
}

export function cityVenueIdForPub(city, pub) {
  return sharedCityVenueIdForPub(city.id, pub);
}

function inBbox(lat, lng, bbox) {
  const [south, west, north, east] = bbox;
  return lat >= south && lat <= north && lng >= west && lng <= east;
}

function truthyOutdoor(pub) {
  return pub.outdoorSeating === true;
}

/**
 * The area a pin prints. A pack covering one town labels every pin with that
 * town; a pack covering a stretch of coast would then put "Llandudno" on a
 * Conwy pub, so the pub's OWN stated locality wins wherever OSM records one.
 * The pack's name is the fallback, never a guess from the postcode.
 */
export function areaLabelForPub(pub, displayName) {
  const locality = String(pub?.locality ?? "").trim();
  return locality || displayName;
}

function buildFilterHints(pub, displayName) {
  const searchParts = new Set(
    [pub.name, pub.address, displayName, pub.locality, pub.cuisine, pub.brewery]
      .map((part) => String(part ?? "").trim().toLowerCase())
      .filter(Boolean),
  );
  return {
    searchText: Array.from(searchParts).join(" "),
    amenities: {
      food: Boolean(pub.cuisine) || pub.kind === "restaurant",
      cocktails: false,
      beerGarden: truthyOutdoor(pub),
      liveSports: false,
      nonAlcoholic: false,
    },
    curation: {
      nearWater: false,
      hasStory: Boolean(pub.wikidata || pub.wikipedia),
    },
    canonical: false,
  };
}

function indexBundle(bundleRows) {
  const prices = new Map();
  const parsed = parseUkPriceBundleRows(bundleRows);
  for (const row of parsed) {
    if (row.standing !== "listed" || row.category !== "beer") continue;
    const rows = prices.get(row.venueId) ?? [];
    rows.push(row);
    prices.set(row.venueId, rows);
  }
  return {
    estimates: indexUkBeerEstimates(bundleRows),
    prices,
    recordedPintVenueIds: parsedBundleSlimHints(parsed).recordedPintVenueIds,
  };
}

/**
 * @param {{ id: string, displayName: string, shortPrefix: string, bbox: [number, number, number, number] }} city
 * @param {{ city?: string, pubs: any[] }} pack
 */
export function buildCitySlim(city, pack, bundleRows = [], bundle = indexBundle(bundleRows)) {
  const { estimates, prices } = bundle;
  const pubs = Array.isArray(pack.pubs) ? pack.pubs : [];
  const slim = [];
  const seenIds = new Set();
  let droppedOob = 0;
  let droppedDup = 0;

  for (const pub of pubs) {
    const lat = Number(pub.lat);
    const lng = Number(pub.lng);
    const name = String(pub.name ?? "").trim();
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (city.id === "birmingham" && isBirminghamMembersClub(pub)) continue;
    if (!inBbox(lat, lng, city.bbox)) {
      droppedOob += 1;
      continue;
    }

    const id = cityVenueIdForPub(city, { name, address: pub.address, lat, lng });
    if (seenIds.has(id)) {
      droppedDup += 1;
      continue;
    }
    seenIds.add(id);

    // Reviewed updates use the unsalted venue key. Match all of its fields
    // before a reviewed price can follow the pub onto a city-salted pin.
    const reviewedId = pub.address
      ? stableVenueIdFromKey(venueCoordsGroupingKey(name, pub.address, lat, lng))
      : null;
    const reviewedPints = reviewedId
      ? (prices.get(reviewedId) ?? []).filter((row) => row.lane === "drink-price-update" && isPintServingField(row.servingSize))
      : [];
    const listed = bundlePricesForCategory([...(prices.get(id) ?? []), ...reviewedPints], "beer").listed;
    const evidence = listed && {
      cheapestPrice: listed.priceGbp,
      cheapestPint: listed.drinkLabel,
      measure: "pint",
      priceSource: listed.publisher,
      ...(pintObservationTime(listed.observedAt) === null ? {} : { priceObservedAt: listed.observedAt.slice(0, 10) }),
    };
    const hasPrice = (!pub.kind || pub.kind === "pub") && evidence && comparablePint(evidence) !== null;
    const price = hasPrice ? evidence : { cheapestPrice: null };
    // A priced pub carries its estimate too. lib/slimPayload.ts drops it from
    // the priced pin.
    const sample = !pub.kind || pub.kind === "pub" ? estimates.get(id) : null;

    slim.push({
      id,
      name,
      lat,
      lng,
      ...(pub.kind ? { kind: pub.kind } : {}),
      ...price,
      ...(sample ? { estimate: { priceGbp: sample.priceGbp, basis: `${sample.basis}:${sample.detail}`, sampleSize: sample.sampleSize, computedAt: sample.computedAt } } : {}),
      borough: areaLabelForPub(pub, city.displayName),
      filterHints: buildFilterHints(pub, city.displayName),
    });
  }

  return { slim, droppedOob, droppedDup };
}

async function buildCity(city, bundle) {
  const packPath = path.join(ROOT, "data", "cities", city.id, "osm_pubs.json");
  const outDir = path.join(ROOT, "public", "data", "cities", city.id);
  const outPath = path.join(outDir, "venues_slim.json");

  try {
    await access(packPath);
  } catch {
    throw new Error(`Missing OSM pack: ${path.relative(ROOT, packPath)} — run fetch:city-pubs first`);
  }

  const osmPack = JSON.parse(await readFile(packPath, "utf8"));
  let pack = osmPack;
  let discoveredVenues = [];
  const discoveryPath = path.join(ROOT, "data", "cities", city.id, "parallel_venues.json");
  try {
    const discoveries = JSON.parse(await readFile(discoveryPath, "utf8"));
    pack = mergeCityVenueSources(pack, discoveries, city);
    discoveredVenues = Array.isArray(discoveries.venues) ? discoveries.venues : [];
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const built = buildCitySlim(city, pack, [], bundle);
  const { droppedOob, droppedDup } = built;
  // A reviewed duplicate discovery is dropped only while it and the OSM pub it
  // duplicates are both served exactly as reviewed. Its old id names that pub.
  const routed = reviewedDuplicateCityVenueIds(
    city.id,
    Array.isArray(osmPack.pubs) ? osmPack.pubs : [],
    discoveredVenues,
    new Set(built.slim.map((venue) => venue.id)),
  );
  const slim = built.slim.filter((venue) => !routed.has(venue.id));
  const coverage = slimBundlePriceCoverage(slim, bundle.recordedPintVenueIds);

  await mkdir(outDir, { recursive: true });
  const text = JSON.stringify({ ...buildShardPayload(slim), ...coverage });
  await writeFile(outPath, text);
  await writeFile(path.join(outDir, CORE_FILE), text);
  await writeFile(
    path.join(outDir, MANIFEST_FILE),
    JSON.stringify({
      version: SHARD_VERSION,
      revision: DATA_REVISION,
      shards: [
        {
          id: "core",
          core: true,
          url: `/data/cities/${city.id}/${CORE_FILE}`,
          count: slim.length,
          bbox: computeBbox(slim),
        },
      ],
    }),
  );

  await recordReviewedDuplicateCityVenueIdAliases(ROOT, city.id, routed, new Set(slim.map((venue) => venue.id)));

  const kb = (Buffer.byteLength(text) / 1024).toFixed(1);
  console.log(
    `${city.id}: ${slim.length} venues → ${path.relative(ROOT, outPath)} (${kb} KB)` +
      (droppedOob || droppedDup || routed.size
        ? `  [dropped oob=${droppedOob} dup=${droppedDup} reviewed=${routed.size}]`
        : ""),
  );
  return slim.length;
}

async function main() {
  const { city: cityArg } = parseArgs(process.argv.slice(2));
  const targets = cityArg
    ? [CITIES[cityArg]].filter(Boolean)
    : Object.values(CITIES).filter((c) => c.enabled);

  if (cityArg && !CITIES[cityArg]) {
    console.error(`Unknown city "${cityArg}". Known: ${Object.keys(CITIES).join(", ")}`);
    process.exit(1);
  }
  if (targets.length === 0) {
    console.error("No cities to build.");
    process.exit(1);
  }

  const bundleRows = expandUkPriceBundleRows(JSON.parse(await readFile(path.join(ROOT, "public/data/uk_prices/rows.json"), "utf8")));
  const bundle = indexBundle(bundleRows);
  for (const city of targets) {
    await buildCity(city, bundle);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
