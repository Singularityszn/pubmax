// Build the UK BASE shards the map streams per viewport, from the two UK-wide
// OSM seed packs: every `amenity=pub` (data/osm/uk/uk_osm_pubs.json) and every
// `amenity=bar` (the `bar` kind of data/osm/uk/uk_osm_venues_drink.json,
// see data/osm/uk/VENUES.md for what earns a row in each).
//
// An UNNAMED pub (an `amenity=pub` OSM maps with a position and no name tag,
// data/osm/uk/uk_osm_unnamed_pubs.json) has an empty display name unless
// the specific address and operator or building evidence have been reviewed.
// The client draws it as a bare "Pub" pin at street zoom only and keeps it out
// of search, lists and plans (lib/ukBasePubs.ts). Its id is still
// `venue-uk-<osm ref>`, so a save or a price attaches to it like to any other
// base pub.
//
// A bar row carries "bar" as a seventh tuple element. A pub row carries six
// elements exactly as before, so folding bars in leaves every pub row's bytes
// untouched and no reader has to be taught a new shape to keep working.
//
// WHY SHARDS AND NOT THE SLIM INDEX. The slim index (venues_slim*.json) is the
// CURATED experience: priced pins, search, filters, crawl routing. Folding
// the country-wide unpriced OSM pack into it would impose that whole payload on
// every phone and leak unverified pubs into curated product systems. So the
// base layer is a separate dataset with its own delivery: a compact manifest
// plus one file per grid cell, fetched only for cells the camera is over and
// only once the camera is zoomed in far enough for individual pins to exist
// (lib/ukBasePubs.ts owns the client half; UK_BASE_MIN_ZOOM owns the gate).
//
// DEDUPE. A matched pub stays in its shard with the owning curated venue id.
// The client suppresses it only while that exact curated venue is drawable.
//
// Ownership is answered three times, in this order. First the `curatedRef` the
// UK seed pack carries, which is the only key that can reconcile datasets with
// no OSM ids at all (curated London) or two OSM objects for one pub. Then, for
// a city pack PROMOTED out of this same base layer, the pub's own OSM id — an
// exact identity, and the one that lets a new area ship without refetching the
// country to re-annotate it. Last, a curated London venue within 45 m whose
// name is the pub's spelt another way ("&" for "and", "Public House", "The",
// an apostrophe), which the seed's exact-name `curatedRef` misses
// (`nearNameOwnerIndex` in lib/outerLondonOwnership.mjs). Nothing is removed
// from the base layer either way, so a `venue-uk-…` id stays resolvable.
//
// TWINS. A pub OSM maps twice, as a node and its building's way under the same
// name within 50 m, ships as the node alone (scripts/lib/ukBaseOsmTwins.mjs),
// and the way's id is recorded as an alias of the node's.
//
// REMOVAL. A refresh that drops an OSM object drops its `venue-uk-…` id. Each
// build compares the rows it publishes with the rows already published and
// records every dropped id in public/data/uk_base_venue_id_aliases.json: the
// same pub's new id, the still-listed curated venue that owned the row, or a
// retired record (scripts/lib/ukBaseVenueIdAliases.mjs). The record is planned
// before anything is published, so a dropped id left resolving to nothing, or
// an alias file that cannot be read, fails the build with the previous shards
// still in place.
//
// JOINED IDS. The owner of each matched row also goes to
// data/uk_base_joined_ids.json, so the server reads what people logged under
// the base id at the pub that owns it (scripts/lib/ukBaseJoinedIds.mjs).
//
// OSM is not a price source. Sampled estimates are projected from the UK price
// bundle, and stay separate from recorded prices.
//
// Run: node scripts/build_uk_base_shards.mjs   (wired into `npm run build`)

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";
import { UK_BASE_VENUE_ALIASES_FILE } from "../lib/venueAliasesFile.mjs";

import {
  SHARD_DIR_NAME,
  UK_BASE_GRID,
  UK_BASE_SHARD_VERSION,
  cellIndexFor,
  cellKey,
  cellBbox,
} from "./lib/ukBaseGrid.mjs";
import { readPromotionLedger } from "./lib/londonOsmPromotion.mjs";
import { nearNameOwnerIndex, outerLondonOwnerForPub, outerLondonOwnerIndex } from "../lib/outerLondonOwnership.mjs";
import { stableVenueIdFromKey, venueGroupingKey } from "./lib/venueCanonicalization.mjs";
import { publishStagedDirectory } from "./lib/atomicDirectoryPublish.mjs";
import {
  planUkBaseVenueIdAliases,
  publishUkBaseWithAliases,
  venueAliasPairs,
} from "./lib/ukBaseVenueIdAliases.mjs";
import { planUkBaseJoinedIds } from "./lib/ukBaseJoinedIds.mjs";
import { mergeOsmTwins, reviewedBarTwins, reviewedLeedsOwner } from "./lib/ukBaseOsmTwins.mjs";
import { publishedOsmName } from "./lib/reviewedOsmNames.mjs";
import { cityVenueIdForPub } from "../lib/cityVenueId.mjs";
import { encodeUkBaseListedPint, packUkBaseListedPints } from "../lib/ukBaseListedPrice.mjs";
import { priceRowReadDay } from "../lib/priceReadDay.mjs";
import { CITIES } from "./fetch_city_osm_pubs.mjs";
import { indexUkBeerEstimates } from "./lib/ukEstimateProjection.mjs";
import { birminghamMemberClubOsmIds } from "./lib/birminghamMemberClubs.mjs";

const { bundleRowsByVenue, parseUkPriceBundleRows } = await tsImport("../lib/ukPriceBundle.ts", import.meta.url);
const { expandUkPriceBundleRows } = await tsImport("../lib/ukPriceBundleStorage.ts", import.meta.url);
const { reviewedClubRows } = await tsImport("./lib/reviewedClubRows.ts", import.meta.url);
const { iePriceRow } = await tsImport("../lib/iePriceRow.ts", import.meta.url);
const { currentBaseListedPint, ukBasePriceRows, curatedReviewedPriceKeys } = await tsImport("../lib/ukBasePublishedPrices.ts", import.meta.url);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PACK_PATH = path.join(ROOT, "data", "osm", "uk", "uk_osm_pubs.json");
const UNNAMED_PACK_PATH = path.join(ROOT, "data", "osm", "uk", "uk_osm_unnamed_pubs.json");
const DRINK_PACK_PATH = path.join(
  ROOT,
  "data",
  "osm",
  "uk",
  "uk_osm_venues_drink.json",
);
const OUT_DIR = path.join(ROOT, "public", "data", SHARD_DIR_NAME);
const IE_PUBS_PATH = path.join(ROOT, "data", "osm", "ie", "ie_osm_pubs.json");
const IE_BARS_PATH = path.join(ROOT, "data", "osm", "ie", "ie_osm_bars.json");
const IE_BATCH_DIR = path.join(ROOT, "data", "ie_prices", "batches");
const LONDON_SLIM_PATH = path.join(ROOT, "public", "data", "venues_slim.json");
const LONDON_VENUE_ALIASES_PATH = path.join(ROOT, "public", "data", "venue_id_aliases.json");
const LONDON_DATASET_PATH = path.join(ROOT, "public", "data", "pint_prices_app_dataset.json");
const OUTER_LONDON_PATH = path.join(ROOT, "data", "osm", "outer_london_osm_pubs.json");
const LONDON_PROMOTION_LEDGER_PATH = path.join(ROOT, "data", "london_osm_promotion", "ledger.json");

// Per-shard ceiling. A cell is one viewport-triggered fetch, so a fat cell is
// felt directly as a stall while panning. The densest cell today (central
// London) sits well under this; a refresh that crosses it means the grid needs
// splitting, not a bigger allowance.
const SHARD_BUDGET_BYTES = 150 * 1024;
// A cell over the budget is CUT IN FOUR rather than shipped fat, and the cut
// repeats at most this many times (0.25° → 0.125° → 0.0625°). The client never
// derives a cell - it reads the manifest and intersects bboxes - so a cell may
// carry its own finer grid without shipping that maths to the phone. Central
// London is the one cell that needs it once bars join the layer.
const MAX_CELL_SPLITS = 2;
// Whole-layer ceiling, so a refresh that doubles the dataset fails CI rather
// than quietly doubling the repository and the cache footprint.
const TOTAL_BUDGET_BYTES = 5 * 1024 * 1024;
// The manifest is fetched in full the first time the camera crosses the zoom
// gate, so it is a real (if deferred) payload line and gets its own budget.
const MANIFEST_BUDGET_BYTES = 64 * 1024;

/** OSM "node/123" → the compact "n123" the shard rows carry. */
export function compactOsmRef(osmId) {
  const [type, id] = String(osmId ?? "").split("/");
  if (!id) return "";
  if (type === "node") return `n${id}`;
  if (type === "way") return `w${id}`;
  if (type === "relation") return `r${id}`;
  return "";
}

/** 5 dp ≈ 1.1 m — finer than the building the pub sits in, and 6 bytes shorter. */
function round5(value) {
  return Math.round(value * 1e5) / 1e5;
}

function hasPosition(pub) {
  return (
    Number.isFinite(pub?.lat) &&
    Number.isFinite(pub?.lng) &&
    compactOsmRef(pub?.osmId) !== ""
  );
}

function isRenderablePub(pub) {
  return (
    typeof pub?.name === "string" && pub.name.trim().length > 0 && hasPosition(pub)
  );
}

/** An unnamed pub is renderable on position alone; it must carry no name. */
function isRenderableUnnamedPub(pub) {
  const named = typeof pub?.name === "string" && pub.name.trim().length > 0;
  return !named && hasPosition(pub);
}

/**
 * One shard row: `[osmRef, name, address, lat, lng, curatedVenueId]`, plus
 * the non-pub kind when present. A UK pub row stays six elements long.
 */
function toRow(pub, curatedVenueId, kind = "pub", country = "uk") {
  const row = [
    typeof pub.ref === "string" && pub.ref ? pub.ref : compactOsmRef(pub.osmId),
    publishedOsmName(pub),
    typeof pub.address === "string" ? pub.address.trim() : "",
    round5(pub.lat),
    round5(pub.lng),
    curatedVenueId,
  ];
  if (kind !== "pub") row.push(kind);
  if (country === "ie") row.push("ie");
  return row;
}

// Both forms work in cached clients. With only a few observations the
// dictionary can cost more than repeating the dates themselves.
function listedPintFields(listedPints) {
  if (!Object.keys(listedPints).length) return {};
  const direct = { listedPints };
  const packed = packUkBaseListedPints(listedPints);
  return JSON.stringify(direct).length < JSON.stringify(packed).length ? direct : packed;
}

function rowIsIreland(row) {
  return Array.isArray(row) && row.slice(6).includes("ie");
}

async function readIrelandPriceRows() {
  const byVenue = new Map();
  let files = [];
  try {
    files = (await readdir(IE_BATCH_DIR)).filter((name) => /^\d{4}-\d{2}-\d{2}(?:-[a-z0-9-]+)?\.jsonl$/.test(name)).sort();
  } catch {
    return byVenue;
  }
  for (const name of files) {
    const text = await readFile(path.join(IE_BATCH_DIR, name), "utf8");
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      const row = iePriceRow(JSON.parse(line));
      if (!row) continue;
      const rows = byVenue.get(row.venueId) ?? [];
      rows.push(row);
      byVenue.set(row.venueId, rows);
    }
  }
  return byVenue;
}

/**
 * Irish pubs and bars with their listed prices. The total base budget is fixed:
 * every Irish pub joins, and only priced Irish bars join beside them so the
 * pack stays under the 5 MiB ceiling.
 */
async function readIrelandVenues() {
  const iePubsPack = JSON.parse(await readFile(IE_PUBS_PATH, "utf8").catch(() => "{}"));
  const ieBarsPack = JSON.parse(await readFile(IE_BARS_PATH, "utf8").catch(() => "{}"));
  const iePriceRows = await readIrelandPriceRows();
  const iePubs = (Array.isArray(iePubsPack?.pubs) ? iePubsPack.pubs : []).filter(isRenderablePub);
  const ieBars = (Array.isArray(ieBarsPack?.bars) ? ieBarsPack.bars : [])
    .filter(isRenderablePub)
    .filter((bar) => iePriceRows.has(`venue-ie-${compactOsmRef(bar.osmId)}`));
  return { iePubs, ieBars, iePriceRows, ieExportedAt: iePubsPack.exportedAt ?? null };
}

function ownerKey(source, id) {
  return `${source}\0${id}`;
}

// A dataset row read from an OSM object owns that object, and keeps it when
// canonicalize:venues merges the row into a venue with another name.
function addRecordedOsmOwners(ownersByOsmId, dataset, venueIdByAppPriceId, drawable) {
  for (const row of dataset) {
    const osmId = /(?:^|\|)osm_overpass\|((?:node|way|relation)\/\d+)(?:\||$)/
      .exec(String(row.data_quality_notes ?? ""))?.[1];
    const venueId = venueIdByAppPriceId.get(row.app_price_id);
    if (osmId && drawable.has(venueId) && !ownersByOsmId.has(osmId)) ownersByOsmId.set(osmId, venueId);
  }
}

async function loadCuratedVenueOwners() {
  const owners = new Map();
  let excludedOsmIds = new Set();
  /** OSM id → curated venue id, for city packs cut out of this base layer. */
  const ownersByOsmId = new Map();
  /**
   * Every curated venue, for the one dataset that carries no `curatedRef` and
   * no city pack to key on: the bars. They are matched the way an outer-London
   * pub is - same name, within 150 m - so a curated bar keeps one pin.
   */
  const curatedVenues = [];
  const londonSlim = JSON.parse(await readFile(LONDON_SLIM_PATH, "utf8"));
  const londonVenues = Array.isArray(londonSlim)
    ? londonSlim
    : Array.isArray(londonSlim?.rows)
      ? londonSlim.rows
      : [];

  for (const venue of londonVenues) {
    owners.set(ownerKey("curated-london-slim", venue.id), venue.id);
  }
  // canonicalize:venues merges duplicate curated records and keeps the old id
  // as an alias. A pub annotated with the merged-away id is owned by the venue
  // that kept it, or it would draw a second pin beside that venue.
  const venueAliases =
    JSON.parse(await readFile(LONDON_VENUE_ALIASES_PATH, "utf8")).aliases ?? {};
  const drawable = new Set(londonVenues.map((venue) => venue.id));
  for (const [from, to] of Object.entries(venueAliases)) {
    if (drawable.has(to)) owners.set(ownerKey("curated-london-slim", from), to);
  }
  curatedVenues.push(...londonVenues);

  const outerPack = JSON.parse(await readFile(OUTER_LONDON_PATH, "utf8"));
  for (const pub of Array.isArray(outerPack?.pubs) ? outerPack.pubs : []) {
    const venueId = outerLondonOwnerForPub(pub, londonVenues, venueAliases) ?? "";
    if (venueId) {
      owners.set(ownerKey("outer-london-osm-seed", pub.osmId), venueId);
    }
  }

  // Pubs promoted out of this same base layer into the London index
  // (scripts/promote_london_osm_pubs.mjs) are owned by their own OSM id, the
  // exact identity, so the seed pack never has to be re-annotated or refetched
  // to stop a promoted pub drawing twice. The curated row is found by the same
  // name-and-distance rule the outer-London seed uses, after the dataset row
  // the promotion wrote (`appPriceId`): canonicalize:venues may since have
  // merged that row into a venue with another name, and the row follows it.
  const londonDataset = JSON.parse(await readFile(LONDON_DATASET_PATH, "utf8"));
  const venueIdByAppPriceId = new Map(
    londonDataset.map((row) => [row.app_price_id, stableVenueIdFromKey(venueGroupingKey(row))]),
  );
  const ledger = await readPromotionLedger(LONDON_PROMOTION_LEDGER_PATH);
  for (const entry of Array.isArray(ledger?.promotions) ? ledger.promotions : []) {
    const rowVenueId = venueIdByAppPriceId.get(entry.appPriceId);
    const venueId =
      (rowVenueId && drawable.has(rowVenueId) ? rowVenueId : null) ??
      outerLondonOwnerForPub(entry, londonVenues, venueAliases) ??
      "";
    if (venueId) ownersByOsmId.set(String(entry.osmId), venueId);
  }
  addRecordedOsmOwners(ownersByOsmId, londonDataset, venueIdByAppPriceId, drawable);

  for (const [cityId, city] of Object.entries(CITIES)) {
    if (!city.enabled) continue;
    const cityPackPath = path.join(ROOT, "data", "cities", cityId, "osm_pubs.json");
    const citySlimPath = path.join(
      ROOT,
      "public",
      "data",
      "cities",
      cityId,
      "venues_slim.json",
    );
    const [cityPack, citySlim] = await Promise.all([
      readFile(cityPackPath, "utf8").then(JSON.parse),
      readFile(citySlimPath, "utf8").then(JSON.parse),
    ]);
    const cityRows = Array.isArray(citySlim)
      ? citySlim
      : Array.isArray(citySlim?.rows)
        ? citySlim.rows
        : [];
    const cityVenueIds = new Set(cityRows.map((venue) => venue.id));
    curatedVenues.push(...cityRows);
    const pubs = Array.isArray(cityPack?.pubs) ? cityPack.pubs : [];
    if (cityId === "birmingham") excludedOsmIds = birminghamMemberClubOsmIds(pubs);
    for (const pub of pubs) {
      const venueId = cityVenueIdForPub(city.id, pub);
      if (cityVenueIds.has(venueId)) {
        owners.set(ownerKey(`city:${cityId}`, pub.osmId), venueId);
        ownersByOsmId.set(String(pub.osmId), venueId);
      }
    }
  }

  return { owners, ownersByOsmId, curatedVenues, londonVenues, excludedOsmIds };
}

// Doors and rooms of one golf clubhouse, Vale Royal Abbey in Whitegate, that OSM
// tags as bars. None is a place to drink that a person can walk into.
// https://cheshiregolf.org.uk/venue/vale-royal-abbey-golf-club
const CLUBHOUSE_ROOM_IDS = new Set([
  "node/3236468978", // Banqueting Hall
  "node/3236472571", // Side Bar and Staff Entrance
  "node/3236475706", // Executive Entrance
  "node/3236475707", // Residential
]);

/**
 * The bars, from the drink pack's `bar` kind (`amenity=bar` and
 * `amenity=biergarten`, data/osm/uk/VENUES.md). A bar already in the pub pack
 * would be two pins for one place, so the pub pack wins on OSM id.
 */
function barsFromDrinkPack(drinkPack, pubOsmIds) {
  const venues = Array.isArray(drinkPack?.venues) ? drinkPack.venues : [];
  const bars = [];
  for (const venue of venues) {
    if (venue?.kind !== "bar") continue;
    if (pubOsmIds.has(String(venue.osmId)) || CLUBHOUSE_ROOM_IDS.has(venue.osmId)) continue;
    bars.push(venue);
  }
  return bars;
}

/**
 * Cut one over-budget cell into four on a grid of half the step. The parts nest
 * inside the parent because the origin is shared, and their ids carry one more
 * decimal (`51.500_-0.250`), so they can never collide with a whole cell's id.
 */
function splitCell(cell) {
  const grid = {
    ...cell.grid,
    latStep: cell.grid.latStep / 2,
    lonStep: cell.grid.lonStep / 2,
  };
  const parts = new Map();
  for (const row of cell.rows) {
    const { latIndex, lonIndex } = cellIndexFor(row[3], row[4], grid);
    const key = cellKey(latIndex, lonIndex, grid);
    let part = parts.get(key);
    if (!part) {
      part = { latIndex, lonIndex, rows: [], grid, splits: cell.splits + 1 };
      parts.set(key, part);
    }
    part.rows.push(row);
  }
  return [...parts.values()];
}

/**
 * Every row of the generation already published, or null when none is (a
 * fresh checkout before the first build).
 */
async function readPublishedRows() {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(path.join(OUT_DIR, "manifest.json"), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  const rows = [];
  for (const shard of manifest.shards) {
    const file = path.join(ROOT, "public", `${manifest.urlPrefix}${shard.id}.json`);
    rows.push(...JSON.parse(await readFile(file, "utf8")).pubs);
  }
  return rows;
}

function formatBytes(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function clubExclusions() {
  const file = path.join(ROOT, UK_BASE_VENUE_ALIASES_FILE);
  const previous = JSON.parse(await readFile(file, "utf8"));
  const pairs = await venueAliasPairs(ROOT);
  return [...pairs.flat(), ...Object.keys(previous.retired ?? {})];
}

async function main() {
  const bundle = expandUkPriceBundleRows(JSON.parse(await readFile(path.join(ROOT, "public/data/uk_prices/rows.json"), "utf8")));
  const { generatedAt: computedAt } = JSON.parse(await readFile(path.join(ROOT, "public/data/uk_prices/manifest.json"), "utf8"));
  const estimates = indexUkBeerEstimates(bundle);
  const listedRows = bundleRowsByVenue(parseUkPriceBundleRows(bundle));
  const pack = JSON.parse(await readFile(PACK_PATH, "utf8"));
  const pubs = Array.isArray(pack?.pubs) ? pack.pubs : [];
  if (pubs.length === 0) {
    throw new Error(`${PACK_PATH} has no pubs — refresh it with npm run fetch:uk-pubs`);
  }
  const drinkPack = JSON.parse(await readFile(DRINK_PACK_PATH, "utf8"));
  const pubOsmIds = new Set(pubs.map((pub) => String(pub.osmId)));
  const bars = barsFromDrinkPack(drinkPack, pubOsmIds);
  if (bars.length === 0) {
    throw new Error(
      `${DRINK_PACK_PATH} has no bars - refresh it with npm run fetch:uk-venues`,
    );
  }
  const { iePubs, ieBars, iePriceRows, ieExportedAt } = await readIrelandVenues();

  const { owners: curatedVenueOwners, ownersByOsmId, curatedVenues, londonVenues, excludedOsmIds } =
    await loadCuratedVenueOwners();
  const nearNameLondonOwner = nearNameOwnerIndex(londonVenues);
  const isPublicCandidate = (pub) => isRenderablePub(pub) && !excludedOsmIds.has(pub.osmId);
  const renderable = pubs.filter(isPublicCandidate);
  // A pub OSM maps with no name, from its own pack. The pack is required: a
  // missing one would quietly drop every unnamed pin from the next publish.
  const unnamedPack = JSON.parse(await readFile(UNNAMED_PACK_PATH, "utf8"));
  const unnamedPubs = Array.isArray(unnamedPack?.pubs) ? unnamedPack.pubs : [];
  if (unnamedPubs.length === 0) {
    throw new Error(
      `${UNNAMED_PACK_PATH} has no pubs — refresh it with npm run fetch:uk-pubs`,
    );
  }
  const renderableUnnamed = unnamedPubs.filter(
    (pub) => isRenderableUnnamedPub(pub) && !pubOsmIds.has(String(pub.osmId)),
  );
  const publicBars = bars.filter(isPublicCandidate);
  const barTwins = reviewedBarTwins(renderable, publicBars);
  const renderableBars = publicBars.filter((bar) => !barTwins.has(compactOsmRef(bar.osmId)));
  const skipped =
    pubs.length -
    renderable.length +
    (unnamedPubs.length - renderableUnnamed.length) +
    (bars.length - renderableBars.length);
  let matchedOwners = 0;

  /** @type {Map<string, {latIndex: number, lonIndex: number, rows: unknown[][]}>} */
  const cells = new Map();
  const addRow = (venue, row) => {
    const { latIndex, lonIndex } = cellIndexFor(venue.lat, venue.lng);
    const key = cellKey(latIndex, lonIndex);
    let cell = cells.get(key);
    if (!cell) {
      cell = { latIndex, lonIndex, rows: [] };
      cells.set(key, cell);
    }
    cell.rows.push(row);
  };

  const pubByRef = new Map();
  const pubRows = renderable.map((pub) => {
    const source = pub.curatedRef?.source;
    const id = pub.curatedRef?.id;
    const curatedVenueId =
      (typeof source === "string" && typeof id === "string"
        ? curatedVenueOwners.get(ownerKey(source, id))
        : undefined) ??
      ownersByOsmId.get(String(pub.osmId)) ??
      reviewedLeedsOwner(pub, curatedVenues) ??
      nearNameLondonOwner(pub) ??
      "";
    const row = toRow(pub, curatedVenueId);
    pubByRef.set(row[0], pub);
    return row;
  });
  // A pub OSM maps twice, as a node and its building's way, ships once.
  const { rows: mergedPubRows, twins } = mergeOsmTwins(pubRows);
  for (const row of mergedPubRows) {
    if (row[5]) matchedOwners += 1;
    addRow(pubByRef.get(row[0]), row);
  }

  // An unnamed pub has no name to match a curated venue on and no `curatedRef`,
  // so it is its own pin with no owner. A promoted one is owned by its OSM id.
  for (const pub of renderableUnnamed) {
    const curatedVenueId = ownersByOsmId.get(String(pub.osmId)) ?? "";
    if (curatedVenueId) matchedOwners += 1;
    addRow(pub, toRow(pub, curatedVenueId));
  }

  // A bar carries neither a `curatedRef` nor a city pack, so ownership is the
  // name-and-distance match the outer-London seed already uses. Without it a
  // curated cocktail bar would get a second, unpriced pin beside itself.
  const barOwner = outerLondonOwnerIndex(curatedVenues);
  for (const bar of renderableBars) {
    const curatedVenueId = ownersByOsmId.get(String(bar.osmId)) ?? barOwner(bar) ?? nearNameLondonOwner(bar) ?? "";
    if (curatedVenueId) matchedOwners += 1;
    addRow(bar, toRow(bar, curatedVenueId, "bar"));
  }
  // A club must have its own identity. Never merge it with a pub, re-use a
  // retired id or transfer the source to a nearby venue.
  const clubs = reviewedClubRows(drinkPack.venues, [
    ...curatedVenues,
    ...[...renderable, ...publicBars].map(({ osmId: id, name, lat, lng }) => ({ id, name, lat, lng })),
  ], new Set([
    ...pubOsmIds, ...unnamedPubs.map((pub) => pub.osmId), ...ownersByOsmId.keys(), ...excludedOsmIds,
    ...await clubExclusions(),
  ]));
  for (const club of clubs) addRow(club, toRow(club, "", "club"));
  for (const pub of iePubs) addRow(pub, toRow(pub, "", "pub", "ie"));
  for (const bar of ieBars) addRow(bar, toRow(bar, "", "bar", "ie"));

  for (const [ref, owner] of barTwins) twins.set(ref, owner);
  const previousRows = await readPublishedRows();
  const nextRows = [...cells.values()].flatMap((cell) => cell.rows);
  const previousUkRows = previousRows ? previousRows.filter((row) => !rowIsIreland(row)) : null;
  const nextUkRows = nextRows.filter((row) => !rowIsIreland(row));
  const aliasPlan = previousUkRows
    ? await planUkBaseVenueIdAliases(
        ROOT,
        previousUkRows,
        nextUkRows,
        new Set(curatedVenues.map((venue) => venue.id)),
        twins,
      )
    : { superseded: [], retired: [], doc: null };
  const joinedPlan = planUkBaseJoinedIds(
    nextUkRows,
    new Map(curatedVenues.map((venue) => [venue.id, venue])),
    await venueAliasPairs(ROOT, aliasPlan.doc?.aliases),
  );

  await mkdir(path.dirname(OUT_DIR), { recursive: true });
  const stagedDir = await mkdtemp(
    path.join(path.dirname(OUT_DIR), `.${SHARD_DIR_NAME}-stage-`),
  );

  try {
    const shards = [];
    const shardBytes = [];
    let totalBytes = 0;
    let fattest = { id: "", bytes: 0, count: 0 };

    const pending = [...cells.values()].map((cell) => ({
      ...cell,
      grid: UK_BASE_GRID,
      splits: 0,
    }));
    /** @type {Array<{key: string, body: string, bytes: number, cell: object}>} */
    const emitted = [];
    let splitCells = 0;
    while (pending.length > 0) {
      const cell = pending.pop();
      const key = cellKey(cell.latIndex, cell.lonIndex, cell.grid);
      cell.rows.sort((a, b) => a[3] - b[3] || a[4] - b[4] || String(a[0]).localeCompare(String(b[0])));
      const listedPints = Object.fromEntries(cell.rows.flatMap((row) => {
        if (row[6] === "club") return [];
        const [ref, sourceName, address, lat, lng, curatedVenueId] = row;
        const isIe = rowIsIreland(row);
        const id = isIe ? `venue-ie-${ref}` : `venue-uk-${ref}`;
        const prices = isIe
          ? iePriceRows.get(id) ?? []
          : ukBasePriceRows({ id, sourceName, address, lat, lng, curatedVenueId }, (venueId) => listedRows.get(venueId) ?? []);
        const pint = currentBaseListedPint(prices);
        return pint ? [[ref, encodeUkBaseListedPint(Math.round(pint.priceGbp * 100), priceRowReadDay({ scraped_at_values: pint.observedAt }))]] : [];
      }));
      const estimateBases = [];
      const cellEstimates = cell.rows.map((row) => {
        if (row[6] === "club" || listedPints[row[0]]) return null;
        const estimate = estimates.get(row[5]) ?? estimates.get(`venue-uk-${row[0]}`);
        if (!estimate) return null;
        if (!estimateBases.includes(estimate.basis)) estimateBases.push(estimate.basis);
        const value = [Math.round(estimate.priceGbp * 100), estimateBases.indexOf(estimate.basis), estimate.sampleSize, estimate.detail];
        if (estimate.computedAt !== computedAt) value.push(estimate.computedAt.slice(0, 10));
        return value;
      });
      const body = JSON.stringify({
        version: UK_BASE_SHARD_VERSION,
        cell: key,
        // An empty tuple keeps each estimate aligned without sending four
        // bytes for every missing price. Existing readers ignore empty tuples.
        ...(cellEstimates.some(Boolean) ? { estimateBases, estimates: cellEstimates.map((entry) => entry ?? []) } : {}),
        ...listedPintFields(listedPints),
        pubs: cell.rows,
      });
      const bytes = Buffer.byteLength(body);
      if (bytes <= SHARD_BUDGET_BYTES) {
        emitted.push({ key, body, bytes, cell });
        continue;
      }
      if (cell.splits >= MAX_CELL_SPLITS) {
        throw new Error(
          `Shard ${key} is ${formatBytes(bytes)} (${cell.rows.length} venues) after ` +
            `${cell.splits} splits, still over the ${formatBytes(SHARD_BUDGET_BYTES)} ` +
            `per-viewport budget. Cut the grid finer rather than raising it.`,
        );
      }
      splitCells += 1;
      pending.push(...splitCell(cell));
    }

    emitted.sort((a, b) => a.key.localeCompare(b.key));
    for (const { key, body, bytes, cell } of emitted) {
      totalBytes += bytes;
      shardBytes.push(bytes);
      if (bytes > fattest.bytes) fattest = { id: key, bytes, count: cell.rows.length };
      await writeFile(path.join(stagedDir, `${key}.json`), body);
      shards.push({
        id: key,
        count: cell.rows.length,
        bbox: cellBbox(cell.latIndex, cell.lonIndex, cell.grid),
      });
    }

    const reviewedKeys = curatedReviewedPriceKeys(nextUkRows.map(([ref, sourceName, address, lat, lng, curatedVenueId]) => ({
      id: `venue-uk-${ref}`, sourceName, address, lat, lng, curatedVenueId,
    })), (id) => listedRows.get(id) ?? []);
    await writeFile(path.join(stagedDir, "curated-reviewed-keys.json"), JSON.stringify(reviewedKeys));

    const manifestBody = JSON.stringify({
      version: UK_BASE_SHARD_VERSION,
      urlPrefix: `/data/${SHARD_DIR_NAME}/`,
      grid: UK_BASE_GRID,
      estimateComputedAt: computedAt,
      generatedFrom: {
        fetchedAt: pack.fetchedAt ?? null,
        barsFetchedAt: drinkPack.fetchedAt ?? null,
        count: nextRows.length,
        pubs: mergedPubRows.length,
        unnamed: renderableUnnamed.length,
        bars: renderableBars.length,
        clubs: clubs.length,
        ireland: {
          pubs: iePubs.length,
          bars: ieBars.length,
          exportedAt: ieExportedAt,
        },
      },
      shards,
    });
    await writeFile(path.join(stagedDir, "manifest.json"), manifestBody);

    const publication = await publishUkBaseWithAliases({
      root: ROOT,
      doc: aliasPlan.doc,
      joinedDoc: joinedPlan.doc,
      publishShards: () =>
        publishStagedDirectory({
          stagedDir,
          targetDir: OUT_DIR,
          requiredFiles: ["manifest.json", "curated-reviewed-keys.json"],
          manifestBudgetBytes: MANIFEST_BUDGET_BYTES,
          totalBudgetBytes: TOTAL_BUDGET_BYTES,
        }),
    });

    console.log(
      [
        `UK base venues → ${shards.length} shards in public/data/${SHARD_DIR_NAME}/`,
        `  packs ............... ${pubs.length} pubs, ${unnamedPubs.length} unnamed pubs, ${bars.length} bars`,
        `  curated owners ...... ${matchedOwners}`,
        `  unusable (dropped) .. ${skipped}`,
        `  osm twins merged .... ${twins.size}`,
        `  shipped ............. ${mergedPubRows.length} pubs, ${renderableUnnamed.length} unnamed pubs, ${renderableBars.length} bars, ${clubs.length} reviewed clubs, ${iePubs.length} Ireland pubs, ${ieBars.length} Ireland bars`,
        `  cells split ......... ${splitCells}`,
        `  manifest ............ ${formatBytes(publication.manifestBytes)} (deferred until the zoom gate)`,
        `  shards total ........ ${formatBytes(totalBytes)}`,
        `  fattest shard ....... ${fattest.id} - ${formatBytes(fattest.bytes)} (${fattest.count} venues)`,
        `  median shard ........ ${formatBytes(median(shardBytes))}`,
        `  joined ids .......... ${Object.keys(joinedPlan.doc.joined).length} (left out: ${joinedPlan.leftOut.join(", ") || "none"})`,
        `  dropped ids ......... ${aliasPlan.superseded.length} re-mapped, ${aliasPlan.retired.length} retired`,
      ].join("\n"),
    );
  } finally {
    await rm(stagedDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
