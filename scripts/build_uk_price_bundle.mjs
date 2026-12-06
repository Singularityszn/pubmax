#!/usr/bin/env node
// Bundle every UK drink price we hold into ONE dataset, each row carrying the
// pub it is about, the drink, the figure, where it came from, the day it was
// observed, and the standing lib/priceTier.ts gives it.
//
//   npm run build:uk-price-bundle
//   npm run build:uk-price-bundle -- --dry-run
//
// WHY A BUNDLE. Prices reach this tree down several lanes and each lane already
// owns its own rules. What did not exist was one place to ask "what do we hold
// about this pub, and how good is it", so a coverage question could only be
// answered by counting four files by hand. The bundle answers it, and answers
// it honestly: an estimate is in the file, labelled an estimate, because a
// coverage report that omits the modelled figures is not a coverage report.
//
// THIS BUILDER INVENTS NOTHING. Every row is a row a lane already produced. It
// carries that lane's own source URL and its own observation day through
// unchanged, and asks lib/priceTier.ts what the row is worth rather than
// deciding for itself.
//
// FOUR RULES.
//
// 1. THE NARROWER GOVERNANCE TABLE BINDS. A row whose source host is refused on
//    permission by lib/harvest/sourcePolicy.ts is dropped and counted, whatever
//    the allowlist says about it. REFUSED_ESTATE_HOSTS in
//    lib/harvest/sourceRegistry.ts names the brand hosts that stay refused.
//
// 2. A DEMO FIXTURE IS NOT A PRICE. lib/drinks.ts already knows how to spot a
//    seeded demo row, and one is never carried into a dataset that claims to say
//    what a pint costs.
//
// 3. A HARVESTED LISTING BEATS AN ESTIMATE FOR THE SAME PUB AND DRINK, and the
//    thing that says so is priceStandingFor, not this file. Both rows are
//    written; the reader asks the decider which one speaks.
//
// 4. EVERY ROW OWES A DAY, AND EVERY PUBLISHED ROW OWES A URL.
//    isValidUkPriceBundleRow refuses the rest and validate-data refuses the file
//    over it.
//
// 5. A PAGE THAT NAMES ANOTHER BRANCH IS NOT THIS PUB'S PRICE. The crawl gave a
//    pub every page on a host it counted one pub on (`pubsOnHost: 1`), so a
//    chain's Barnsley page priced its Birmingham branch. A site-harvest row
//    whose source URL names a branch the pub never states about itself
//    (pageNamesAnotherBranch in lib/harvest/ukPriceCrawl.ts) is dropped and
//    counted. The ledger keeps the row as the crawl wrote it.
//
// The estimate engine is imported here deliberately, and this script is named in
// lib/priceAuthorityLint.mjs for it: the bundle PRESENTS an
// estimate as an estimate, which is exactly the exception that list exists for.

import { listedMapDrinkCoverageRows } from "@/lib/listedMapDrinkCoverage";

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  bundleDrinkFieldsFromPrintedName,
} from "@/lib/bundleDrinkFields";
import { isDemoDrinkProvenance } from "@/lib/drinks";
import { GUINNDEX_PUBLISHER, GUINNDEX_SOURCE_ID } from "@/lib/harvest/guinndex";
import { PUBWATCH_PACKS, PUBWATCH_PUBLISHER, PUBWATCH_SOURCE_ID, pubWatchPageNamesPub, pubWatchVenueRef } from "@/lib/harvest/pubwatch";
import { CHEAPEST_PINT_PUBLISHER } from "../lib/areaEstimateSamples.mjs";
import { CHEAPEST_PINT_SOURCE_ID } from "@/lib/harvest/cheapestPint";
import {
  harvestSource,
  isHarvestableDrinkUpdateUrl,
} from "@/lib/harvest/sourcePolicy";
import { pageNamesAnotherBranch } from "@/lib/harvest/ukPriceCrawl";
import { ESTIMATE_DRINK_CATEGORIES, estimateForPub } from "@/lib/priceEstimate";
import { normalizeSiteHarvestLedgerRow } from "@/lib/siteHarvestLedgerCore";
import { estimateBaselines } from "@/lib/priceEstimateBaselines";
import { loadUkEstimateModel } from "./lib/loadUkEstimateModel.mjs";
import { buildClock } from "./lib/buildClock.mjs";
import { CITIES } from "./fetch_city_osm_pubs.mjs";
import {
  bundleRowSupersedes,
  isCategoryQuarantined,
  isValidUkPriceBundleRow,
  ukPriceBundleCollectKey,
  UK_PRICE_BUNDLE_VERSION,
} from "@/lib/ukPriceBundle";
import { stableVenueIdFromKey } from "@/lib/venues";
import { boroughNameForPoint } from "../lib/londonBoroughPoint.mjs";
import {
  haversineMeters,
  namesLikelySamePub,
  normalizeVenueIdentityName,
} from "./lib/venueCanonicalization.mjs";

const ROOT = process.cwd();
const OSM_DRINK_VENUES = path.join(ROOT, "data/osm/uk/uk_osm_venues_drink.json");
const OSM_PUBS = path.join(ROOT, "data/osm/uk/uk_osm_pubs.json");
const OSM_UNNAMED_PUBS = path.join(ROOT, "data/osm/uk/uk_osm_unnamed_pubs.json");
const UK_BASE_MANIFEST = path.join(ROOT, "public/data/uk_base/manifest.json");
const DRINK_UPDATES = path.join(
  ROOT,
  "public/data/drink_price_updates/latest.json",
);
const BOUNDARIES = path.join(ROOT, "data/london_boroughs_simplified.json");
const LONDON_SLIM = path.join(ROOT, "public/data/venues_slim.json");
const VENUE_ALIASES = path.join(ROOT, "public/data/venue_id_aliases.json");
const VENUE_DETAILS = path.join(ROOT, "data/generated/venue_details.jsonl");
const HARVEST_LEDGER_ROWS = path.join(
  ROOT,
  "data-harvest/uk_prices/rows.jsonl",
);
const PUBLISHED_HARVEST_ROWS = path.join(
  ROOT,
  "data/uk_prices/site_harvest.jsonl",
);
/**
 * Region scrape packs: rows in the site-harvest shape, each read off the pub's
 * own menu page or its operator's menu, and matched to a venue by point and
 * name. They join lane one beside the crawl ledger and are never copied into it.
 */
const REGION_HARVEST_FILES = [path.join(ROOT, "data/uk_prices/london_scrape.jsonl")];
const GUINNDEX_ROWS = path.join(ROOT, "data/uk_prices/guinndex.json");
const GUINNDEX_LISTING = { sourceId: GUINNDEX_SOURCE_ID, publisher: GUINNDEX_PUBLISHER };
/** Each third party's price pack and the registry row that permits it. */
const LISTING_PACKS = [
  { file: GUINNDEX_ROWS, listing: GUINNDEX_LISTING },
  ...Object.values(PUBWATCH_PACKS).map(({ file }) => ({
    file: path.join(ROOT, file),
    listing: { sourceId: PUBWATCH_SOURCE_ID, publisher: PUBWATCH_PUBLISHER },
  })),
  { file: path.join(ROOT, "data/uk_prices/pubexchange.json"), listing: { sourceId: "pubexchange-uk", publisher: "The Pub Exchange" } },
  {
    file: path.join(ROOT, "data/uk_prices/cheapestpint.json"),
    listing: { sourceId: CHEAPEST_PINT_SOURCE_ID, publisher: CHEAPEST_PINT_PUBLISHER },
  },
];
const OUT_DIR = path.join(ROOT, "public/data/uk_prices");

const DRY_RUN = process.argv.includes("--dry-run");

const isDirectRun =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

const read = (file) => JSON.parse(readFileSync(file, "utf8"));

const boroughCode = (name) =>
  name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function ukBaseVenueId(osmId) {
  if (typeof osmId !== "string") return null;
  const match = /^(node|way|relation)\/(\d+)$/.exec(osmId.trim());
  return match ? `venue-uk-${match[1][0]}${match[2]}` : null;
}

/** Every pub the shipped base shards serve, read once. */
export function basePubs() {
  if (!existsSync(UK_BASE_MANIFEST)) return [];
  const manifest = read(UK_BASE_MANIFEST);
  const pubs = [];
  for (const shard of manifest.shards ?? []) {
    const file = path.join(
      ROOT,
      "public",
      manifest.urlPrefix,
      `${shard.id}.json`,
    );
    if (!existsSync(file)) continue;
    for (const pub of read(file).pubs ?? []) {
      // An unnamed pub (name "") has no name to model or match a price on.
      if (pub[1] === "") continue;
      pubs.push({ ref: pub[0], name: pub[1], lat: pub[3], lng: pub[4], curatedVenueId: pub[5] });
    }
  }
  return pubs;
}

/**
 * The curated venue that owns each base pub, read off the shipped shards. A
 * promoted pub is one pub with two ids, and writing a row under each would
 * double every count this bundle exists to report.
 */
export function curatedOwners(pubs) {
  const owners = new Map();
  for (const pub of pubs) {
    if (typeof pub.curatedVenueId === "string" && pub.curatedVenueId.length > 0) {
      owners.set(pub.ref, pub.curatedVenueId);
    }
  }
  return owners;
}

// A pub OSM redrew as a new object is the same pub only this close and under
// the same name: the radius scripts/fetch_city_osm_pubs.mjs collapses two
// objects of one pub at.
const REDRAWN_PUB_METERS = 30;

/**
 * The base pub a harvested row's pub was redrawn as. A row is keyed by the OSM
 * object it was read against, and when OSM redraws that pub as a new object
 * the old ref leaves the base layer, so the row follows the same pub to its
 * new object: the same name within REDRAWN_PUB_METERS of the row's own point.
 * Null when the pub left OSM altogether.
 */
function redrawnBasePub(row, pubs) {
  const name = normalizeVenueIdentityName(row.name);
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let best = null;
  let bestMetres = Number.POSITIVE_INFINITY;
  for (const pub of pubs) {
    const metres = haversineMeters(lat, lng, pub.lat, pub.lng);
    if (metres > REDRAWN_PUB_METERS || metres >= bestMetres) continue;
    if (!namesLikelySamePub(name, normalizeVenueIdentityName(pub.name))) continue;
    best = pub;
    bestMetres = metres;
  }
  return best;
}

/**
 * The venue each harvested ref is served as: its curated owner, and for a ref
 * that left the base layer, whatever serves the pub it was redrawn as, so a
 * price read before the redraw stays on the pub it was read for.
 */
export function siteHarvestOwners(harvestRows, pubs, owners) {
  const served = new Set(pubs.map((pub) => pub.ref));
  const resolved = new Map(owners);
  for (const ledgerRow of harvestRows) {
    const ref =
      typeof ledgerRow?.venueId === "string" ? ledgerRow.venueId.replace(/^venue-uk-/, "") : null;
    if (!ref || served.has(ref) || resolved.has(ref)) continue;
    const successor = redrawnBasePub(ledgerRow, pubs);
    if (successor) resolved.set(ref, owners.get(successor.ref) ?? `venue-uk-${successor.ref}`);
  }
  return resolved;
}

/** The site-harvest rows, preferring the live ledger and falling back to the published copy. */
function siteHarvestRows() {
  const file = existsSync(HARVEST_LEDGER_ROWS)
    ? HARVEST_LEDGER_ROWS
    : PUBLISHED_HARVEST_ROWS;
  if (!existsSync(file)) return { rows: [], from: null };
  return { rows: jsonLines(file), from: path.relative(ROOT, file) };
}

/** Every region scrape pack's rows, in file order. */
export function regionHarvestRows() {
  return REGION_HARVEST_FILES.filter((file) => existsSync(file)).flatMap((file) => jsonLines(file));
}

/**
 * True for a site-harvest bundle row that a region scrape pack produced. A
 * pack read is its page at its read instant, so the ledger audit, which holds
 * every other site-harvest row to a ledger row, can leave these out.
 */
export function regionHarvestBundleRowTest() {
  const reads = new Set(regionHarvestRows().map((row) => `${row.sourceUrl}|${row.observedAt}`));
  return (row) => row.lane === "site-harvest" && reads.has(`${row.sourceUrl}|${row.observedAt}`);
}

function jsonLines(file) {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter((row) => row && typeof row === "object");
}

/** Every lane's rows, gathered once, with the drops counted into `report`. */
export async function collectRows(report, computedAt) {
  const notes = [];
  const held = new Map();

  // ONE ROW PER PUB, DRINK AND LANE. What decides is the FRESHEST READING
  // first, and the cheapest figure within it second.
  //
  // Each half answers a different question. A lane states many lines for one
  // pub's beer in ONE reading, and the figure a drinker can walk in and pay is
  // the lowest of them, so the cheapest wins there; keeping whichever happened
  // to be read first would publish an arbitrary one. Across two readings of the
  // same page, though, cheapest-wins publishes LAST YEAR'S price the moment a
  // pub puts a figure up, and dates it to the day it was cheap. A reading is
  // stamped once per page, so the rows of one page share an instant and tie
  // into the cheapest rule, and a later reading supersedes an earlier one whole.
  const push = (row) => {
    if (isCategoryQuarantined(row)) {
      report.droppedCategoryContradiction += 1;
      return;
    }
    if (!isValidUkPriceBundleRow(row)) {
      report.droppedInvalidRow += 1;
      return;
    }
    const key = ukPriceBundleCollectKey(row);
    if (!bundleRowSupersedes(row, held.get(key))) return;
    held.set(key, row);
  };

  // --- lane 1: the pub's own site, read by scripts/harvest/uk-prices --------
  const harvest = siteHarvestRows();
  const regionRows = regionHarvestRows();
  const laneOneRows = [...harvest.rows, ...regionRows];
  const pubs = basePubs();
  const owners = curatedOwners(pubs);
  const snapshotPubs = osmSnapshotPubs();
  addSiteHarvestRows(laneOneRows, {
    owners: siteHarvestOwners(laneOneRows, pubs, owners),
    servedRefs: new Set(pubs.map((pub) => pub.ref)),
    push,
    report,
    boundaries: existsSync(BOUNDARIES) ? read(BOUNDARIES) : null,
    venueAliases: existsSync(VENUE_ALIASES) ? read(VENUE_ALIASES).aliases ?? {} : {},
    pubIdentities: osmPubIdentities(snapshotPubs),
  });
  notes.push(
    harvest.from
      ? `site-harvest: ${harvest.rows.length} row(s) read from ${harvest.from}`
      : "site-harvest: no crawl output present, so this lane contributed nothing",
  );
  notes.push(`site-harvest: ${regionRows.length} region scrape row(s) read`);

  // --- lane 2: the reviewed drink-price publish ----------------------------
  if (existsSync(DRINK_UPDATES)) {
    const updates = read(DRINK_UPDATES).updates ?? [];
    addDrinkPriceUpdateRows(updates, push, report);
    notes.push(`drink-price-update: ${updates.length} row(s) considered`);
  }

  // --- lane 3: third parties' price listings, each under its own exception --
  const baselineDays = ownReadingDays(held.values(), curatedBaselineDays());
  const drinkIdentities = osmPubIdentities(read(OSM_DRINK_VENUES).venues ?? []);
  const leftDays = operatorLeftDays();
  for (const { file, listing } of LISTING_PACKS) {
    if (!existsSync(file)) continue;
    const pack = read(file);
    const listingRows = Array.isArray(pack.rows) ? pack.rows : [];
    addListingSiteRows(listingRows, {
      listing,
      owners,
      servedRefs: new Set(pubs.map((pub) => pub.ref)),
      venueAliases: existsSync(VENUE_ALIASES) ? read(VENUE_ALIASES).aliases ?? {} : {},
      baselineDays,
      pubIdentities: drinkIdentities,
      leftDays,
      push,
      report,
    });
    notes.push(`listing-site: ${listingRows.length} ${listing.publisher} row(s) considered from ${path.relative(ROOT, file)}`);
  }

  // --- lane 4: the modelled figures, labelled as modelled ------------------
  const model = await loadUkEstimateModel(ROOT, { bundleRows: [...held.values()], computedAt });
  const unnamed = read(OSM_UNNAMED_PUBS).pubs ?? [];
  let pubCount = addEstimateRows([...snapshotPubs, ...unnamed], owners, push, report, model);
  const estimatedVenues = new Set(
    [...held.values()].filter((row) => row.standing === "estimate" && row.category === "beer").map((row) => row.venueId),
  );
  const cityPubs = Object.values(CITIES).filter((city) => city.enabled).flatMap((city) => {
    const pack = read(path.join(ROOT, "public/data/cities", city.id, "venues_slim.json"));
    return pack.rows.filter((pub) => (!pub.kind || pub.kind === "pub") && pub.cheapestPrice === null && !estimatedVenues.has(pub.id))
      .map((pub) => ({ ...pub, locality: pub.borough }));
  });
  pubCount += addEstimateRows(cityPubs, owners, push, report, model);
  notes.push(
    `estimate: ${pubCount} UK pub(s) offered to the engine, ${report.pubsWithNoBasis} with no basis`,
  );

  const rows = [...held.values()];
  rows.sort(
    (a, b) =>
      a.venueId.localeCompare(b.venueId) ||
      a.category.localeCompare(b.category) ||
      a.lane.localeCompare(b.lane),
  );
  return { rows, notes, harvest };
}

// A base pub has no curated record to carry its place, so a subtype view that
// ranks London pubs could not place it. Its own ledger row states the point the
// pub was read at; the borough is that point's, and a point outside every
// London borough gets nothing, which is what keeps the view to London.
function londonBasePlace(venueId, row, drinkFields, boundaries) {
  if (!boundaries || !venueId.startsWith("venue-uk-") || !drinkFields.drinkSubtype) return {};
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  const londonBorough = boroughNameForPoint(lat, lng, boundaries);
  return londonBorough ? { lat, lng, londonBorough } : {};
}

/** Every pub in the committed OSM snapshot, read once. */
function osmSnapshotPubs() {
  const snapshot = read(OSM_PUBS);
  return Array.isArray(snapshot) ? snapshot : (snapshot.pubs ?? []);
}

/**
 * What each snapshot pub states about itself that a branch URL could name it
 * by, keyed by OSM id: its name, locality, address and own stated website.
 */
export function osmPubIdentities(snapshotPubs) {
  const identities = new Map();
  for (const pub of snapshotPubs) {
    if (typeof pub?.osmId !== "string") continue;
    identities.set(pub.osmId, {
      name: pub.name ?? null,
      locality: pub.locality ?? null,
      address: pub.address ?? null,
      website: pub.website ?? null,
    });
  }
  return identities;
}

/**
 * Whether a ledger row's source page names a branch that is not its pub. The
 * pub is named by the name the crawl matched (the row's own) and by the
 * snapshot's current name, with the snapshot's locality, address and website,
 * and the row is refused only when the page names neither.
 */
function rowNamesAnotherBranch(row, pubIdentities) {
  const snapshot = pubIdentities.get(row.osmId) ?? {};
  const identities = [{ ...snapshot, name: row.name ?? null }];
  if (typeof snapshot.name === "string" && snapshot.name !== row.name) identities.push(snapshot);
  return identities.every((identity) => pageNamesAnotherBranch(row.sourceUrl, identity));
}

/**
 * Lane one: the prices a pub's or a chain's own site stated.
 *
 * `pubIdentities` maps an OSM id to what that pub states about itself
 * (osmPubIdentities); see rowNamesAnotherBranch.
 */
export function addSiteHarvestRows(
  harvestRows,
  { owners, servedRefs, push, report, boundaries = null, venueAliases = {}, pubIdentities = new Map() },
) {
  for (const ledgerRow of harvestRows) {
    const row = normalizeSiteHarvestLedgerRow(ledgerRow);
    if (!isHarvestableDrinkUpdateUrl(row.sourceUrl ?? "")) {
      report.droppedRefusedHost += 1;
      continue;
    }
    // RULE 5: a page that names another branch is that branch's price.
    if (rowNamesAnotherBranch(row, pubIdentities)) {
      report.droppedOtherBranch += 1;
      continue;
    }
    const osmRef =
      typeof row.venueId === "string"
        ? row.venueId.replace(/^venue-uk-/, "")
        : null;
    // A base pub that left OSM, and was not redrawn as another object, is no
    // pin any reader can open, so its price has nowhere honest to sit.
    const leftTheBase =
      servedRefs.size > 0 &&
      typeof row.venueId === "string" &&
      row.venueId.startsWith("venue-uk-") &&
      !servedRefs.has(osmRef) &&
      !owners.has(osmRef);
    // A curated id canonicalize:venues merged away resolves to the venue that
    // kept the pub, so the append-only ledger never has to be rewritten.
    const ownedId = (osmRef && owners.get(osmRef)) || row.venueId;
    const venueId = venueAliases[ownedId] ?? ownedId;
    if (leftTheBase || typeof venueId !== "string" || venueId.length === 0) {
      report.droppedUnresolvedVenue += 1;
      continue;
    }
    const drinkFields = bundleDrinkFieldsFromPrintedName(
      row.drinkLabel ?? row.drinkName ?? null,
      row.category,
    );
    push({
      venueId,
      name: row.name ?? null,
      category: row.category,
      priceGbp: row.priceGbp,
      lane: "site-harvest",
      standing: "listed",
      sourceUrl: row.sourceUrl,
      publisher: row.host ?? null,
      observedAt: row.observedAt,
      basis: null,
      sampleSize: null,
      ...(row.servingSize !== undefined ? { servingSize: row.servingSize } : {}),
      ...(row.priceColumn !== undefined ? { priceColumn: row.priceColumn } : {}),
      ...drinkFields,
      ...londonBasePlace(venueId, row, drinkFields, boundaries),
    });
  }
}

/** The key a venue's own reading of one drink category is filed under. */
export function ownReadingKey(venueId, category) {
  return `${venueId}|${category}`;
}

/**
 * The newest day each venue's own prices of each drink category were read:
 * the curated pint on record, or any listed row the pub's own site or a
 * reviewed publish gave. Keyed by `ownReadingKey`.
 */
export function ownReadingDays(heldRows, curatedDays) {
  const days = new Map(curatedDays);
  for (const row of heldRows) {
    if (row.standing !== "listed" || (row.lane !== "site-harvest" && row.lane !== "drink-price-update")) continue;
    const day = typeof row.observedAt === "string" ? row.observedAt.slice(0, 10) : "";
    const key = ownReadingKey(row.venueId, row.category);
    if (day && !(days.get(key) >= day)) days.set(key, day);
  }
  return days;
}

/**
 * The last day each curated venue traded under an operator that has since left
 * it, read off the dataset's `price_superseded` markers (lib/priceRowEligibility).
 */
function operatorLeftDays() {
  if (!existsSync(VENUE_DETAILS)) {
    throw new Error(`${path.relative(ROOT, VENUE_DETAILS)} is missing: run npm run build:venue-details first`);
  }
  const days = new Map();
  for (const line of readFileSync(VENUE_DETAILS, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const detail = JSON.parse(line);
    for (const row of Array.isArray(detail?.rows) ? detail.rows : []) {
      const day = row?.price_superseded?.left_on;
      if (typeof detail.id === "string" && typeof day === "string" && !(days.get(detail.id) >= day)) days.set(detail.id, day);
    }
  }
  return days;
}

/** The day each curated venue's own pint price on record was read. */
function curatedBaselineDays() {
  const slim = existsSync(LONDON_SLIM) ? read(LONDON_SLIM) : null;
  const days = new Map();
  for (const row of Array.isArray(slim?.rows) ? slim.rows : []) {
    if (typeof row?.id === "string" && typeof row.priceObservedAt === "string") {
      days.set(ownReadingKey(row.id, "beer"), row.priceObservedAt.slice(0, 10));
    }
  }
  return days;
}

/**
 * Why a PubWatch row may not name the pub at its OSM reference, or null. The
 * page must sit at that reference in one of the packs' regions, and its pub name
 * must agree with the OSM name there. A reference with no OSM name is held back.
 */
function pubWatchRowRefusal(pathname, baseRef, pubIdentities) {
  if (!baseRef || !Object.keys(PUBWATCH_PACKS).some((pack) => pubWatchVenueRef(pathname, pack) === baseRef)) return "droppedOtherBranch";
  const osmId = baseRef.replace(/^([nwr])(\d+)$/, (_, type, id) => `${{ n: "node", w: "way", r: "relation" }[type]}/${id}`);
  const name = pubIdentities.get(osmId)?.name;
  if (typeof name !== "string" || !name.trim()) return "droppedUnnamed";
  return pubWatchPageNamesPub(pathname, name) ? null : "droppedOtherBranch";
}

/**
 * Lane three: a third party's price listing, such as the Guinndex UK.
 *
 * THE REGISTRY STILL BINDS. A row reaches the bundle only while the listing's
 * registry row allows reading and its page sits on that row's own host. A row
 * names its drink category, and a Guinndex row, which names none, is beer.
 * A PRICE ON RECORD THAT IS NEWER WINS. A row older than the day the pub's own
 * prices of the same drink category were last read (`ownReadingDays`) is
 * dropped, so a listing snapshot never stands beside a fresher menu from the
 * pub itself. A newer wine read never drops an older pint.
 * A PRICE FROM A PAST OPERATOR IS HISTORY. A row read on or before the day the
 * pub's operator left it (`operatorLeftDays`) is dropped.
 */
export function addListingSiteRows(
  listingRows,
  { listing = GUINNDEX_LISTING, owners, servedRefs, venueAliases = {}, baselineDays = new Map(), pubIdentities = new Map(), leftDays = new Map(), push, report },
) {
  const source = harvestSource(listing.sourceId);
  const host = source ? new URL(source.url).host : null;
  for (const row of listingRows) {
    let url = null;
    try {
      url = new URL(row?.sourceUrl);
    } catch {
      url = null;
    }
    if (!source?.access.allowed || !url || url.host !== host || !isHarvestableDrinkUpdateUrl(url.href)) {
      report.droppedRefusedHost += 1;
      continue;
    }
    // Wetherspoon left the Savoy on 8 November 2026. Its older listing is a past operator's price.
    // https://www.swindonadvertiser.co.uk/news/26688113.swindon-wetherspoons-pub-confirms-exact-date-closure/
    if (url.href === "https://guinndex.co.uk/pub/the-savoy-jd-wetherspoon-swindon" &&
        typeof row.observedAt === "string" && row.observedAt.slice(0, 10) <= "2026-11-08") continue;
    const baseRef =
      typeof row.venueId === "string" && row.venueId.startsWith("venue-uk-") ? row.venueId.slice("venue-uk-".length) : null;
    if (baseRef && servedRefs.size > 0 && !servedRefs.has(baseRef) && !owners.has(baseRef)) {
      report.droppedUnresolvedVenue += 1;
      continue;
    }
    if (listing.sourceId === PUBWATCH_SOURCE_ID) {
      const refusal = pubWatchRowRefusal(url.pathname, baseRef, pubIdentities);
      if (refusal) {
        report[refusal] = (report[refusal] ?? 0) + 1;
        continue;
      }
    }
    const ownedId = (baseRef && owners.get(baseRef)) || row.venueId;
    const venueId = venueAliases[ownedId] ?? ownedId;
    if (typeof venueId !== "string" || venueId.length === 0) {
      report.droppedUnresolvedVenue += 1;
      continue;
    }
    const leftOn = leftDays.get(venueId);
    if (leftOn && typeof row.observedAt === "string" && row.observedAt.slice(0, 10) <= leftOn) {
      report.droppedBeforeOperatorChange += 1;
      continue;
    }
    const category = normalizeSiteHarvestLedgerRow({ category: typeof row.category === "string" ? row.category : "beer", drinkLabel: row.drinkLabel }).category;
    const baselineDay = baselineDays.get(ownReadingKey(venueId, category));
    if (baselineDay && typeof row.observedAt === "string" && baselineDay > row.observedAt.slice(0, 10)) {
      report.droppedOlderThanOnRecord += 1;
      continue;
    }
    push({
      venueId,
      name: typeof row.venueName === "string" ? row.venueName : null,
      category,
      priceGbp: row.priceGbp,
      lane: "listing-site",
      standing: "listed",
      sourceUrl: url.href,
      publisher: listing.publisher,
      observedAt: row.observedAt,
      basis: null,
      sampleSize: null,
      ...(typeof row.servingSize === "string" ? { servingSize: row.servingSize } : {}),
      ...bundleDrinkFieldsFromPrintedName(row.drinkLabel ?? null, category),
    });
  }
}

/** Lane two: the reviewed drink-price publish. */
function addDrinkPriceUpdateRows(updates, push, report) {
  for (const update of updates) {
    const provenance = {
      source: update?.source?.label ?? "",
      licence: update?.source?.licence ?? "",
      observedAt: update?.observedAt ?? "",
    };
    if (isDemoDrinkProvenance(provenance)) {
      report.droppedDemoFixture += 1;
      continue;
    }
    if (!isHarvestableDrinkUpdateUrl(update?.source?.url ?? "")) {
      report.droppedRefusedHost += 1;
      continue;
    }
    const category = normalizeSiteHarvestLedgerRow(update).category;
    push({
      venueId: stableVenueIdFromKey(update.venueKey),
      name: null,
      category,
      priceGbp: update.priceGbp,
      lane: "drink-price-update",
      standing: "listed",
      sourceUrl: update.source.url,
      publisher: update.source.label ?? null,
      observedAt: update.observedAt,
      basis: null,
      sampleSize: null,
      ...(update.servingSize !== undefined ? { servingSize: update.servingSize } : {}),
      ...bundleDrinkFieldsFromPrintedName(update.drinkName, category),
    });
  }
}

// The curated venues that themselves state they serve cocktails, from the
// dataset's own cocktails column. A pub nobody has said that about never gets a
// modelled cocktail price.
function cocktailVenueIds() {
  const slim = existsSync(LONDON_SLIM) ? read(LONDON_SLIM) : null;
  const rows = Array.isArray(slim?.rows) ? slim.rows : [];
  return new Set(
    rows.filter((row) => row?.filterHints?.amenities?.cocktails === true).map((row) => row.id),
  );
}

/** Lane three: the modelled figures, labelled as modelled. */
function addEstimateRows(pubs, owners, push, report, model) {
  const baselines = estimateBaselines();
  const boundaries = existsSync(BOUNDARIES) ? read(BOUNDARIES) : null;
  const servesCocktails = cocktailVenueIds();
  for (const pub of pubs) {
    const baseId = ukBaseVenueId(pub.osmId);
    const osmRef = baseId?.replace(/^venue-uk-/, "");
    const venueId = pub.id ?? (owners.get(osmRef) || baseId);
    if (!venueId) continue;
    const boroughName =
      boundaries && Number.isFinite(pub.lat) && Number.isFinite(pub.lng)
        ? boroughNameForPoint(pub.lat, pub.lng, boundaries)
        : null;
    const modelled = {
      operator: pub.operator ?? null,
      website: pub.website ?? null,
      postcode: pub.postcode ?? null,
      londonBoroughCode: boroughName ? boroughCode(boroughName) : null,
      servesCocktails: servesCocktails.has(venueId),
    };
    // The engine models a PINT first, then each non-beer drink it holds a
    // London basis for. Every row is filed under the drink it was modelled for.
    let modelledAny = false;
    for (const category of ["beer", ...ESTIMATE_DRINK_CATEGORIES]) {
      const engine = estimateForPub(modelled, baselines, category);
      const sampled = category === "beer" ? model.estimateFor({ ...pub, id: baseId ?? venueId }) : null;
      // A chain's own menu is the narrowest claim. Recorded prices nearby beat any area average.
      const estimate = engine?.basis === "chain_menu" ? engine : sampled?.basis === "nearby" ? sampled : engine ?? sampled;
      if (!estimate) continue;
      modelledAny = true;
      push({
        venueId,
        name: pub.name || null,
        category,
        priceGbp: estimate.priceGbp,
        lane: "estimate",
        standing: "estimate",
        sourceUrl: null,
        publisher: null,
        observedAt: estimate.computedAt,
        basis: `${estimate.basis}:${estimate.basisKey ?? estimate.detail}`,
        sampleSize: estimate.sampleSize,
        ...(estimate.operatorCount !== undefined ? { operatorCount: estimate.operatorCount } : {}),
      });
    }
    if (!modelledAny) report.pubsWithNoBasis += 1;
  }
  return pubs.length;
}

async function main() {
  const report = {
    droppedRefusedHost: 0,
    droppedOtherBranch: 0,
    droppedUnnamed: 0,
    droppedDemoFixture: 0,
    droppedUnresolvedVenue: 0,
    droppedInvalidRow: 0,
    droppedCategoryContradiction: 0,
    droppedOlderThanOnRecord: 0,
    droppedBeforeOperatorChange: 0,
    pubsWithNoBasis: 0,
  };
  const generatedAt = buildClock().toISOString();
  const { rows, notes, harvest } = await collectRows(report, generatedAt);

  const byStanding = {};
  const byLane = {};
  for (const row of rows) {
    byStanding[row.standing] = (byStanding[row.standing] ?? 0) + 1;
    byLane[row.lane] = (byLane[row.lane] ?? 0) + 1;
  }

  const manifest = {
    version: UK_PRICE_BUNDLE_VERSION,
    generatedAt,
    sourceDateEpoch: Math.floor(Date.parse(generatedAt) / 1000),
    rowsPath: "/data/uk_prices/rows.json",
    counts: {
      rows: rows.length,
      venues: new Set(rows.map((row) => row.venueId)).size,
      byStanding,
      byLane,
    },
    notes: [
      ...notes,
      `dropped: ${report.droppedRefusedHost} on a host refused on permission, ${report.droppedOtherBranch} read off another branch's page, ${report.droppedUnnamed} PubWatch row(s) held without an OSM name, ${report.droppedDemoFixture} demo fixture(s), ${report.droppedUnresolvedVenue} with no resolvable venue, ${report.droppedInvalidRow} failing the row shape, ${report.droppedCategoryContradiction} evidenced category contradiction(s), ${report.droppedOlderThanOnRecord} listing(s) older than the price on record, ${report.droppedBeforeOperatorChange} listing(s) from before an operator change`,
    ],
  };

  if (DRY_RUN) {
    console.log(JSON.stringify(manifest, null, 2));
    return;
  }

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(path.join(OUT_DIR, "rows.json"), `${JSON.stringify(rows)}\n`);
  writeFileSync(
    path.join(OUT_DIR, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  writeFileSync(path.join(OUT_DIR, "listed_coverage.json"), `${JSON.stringify(listedMapDrinkCoverageRows(rows))}\n`);

  // The published copy of the crawl's own rows, so the bundle is reproducible
  // from the tree rather than from a working directory nobody commits.
  if (harvest.rows.length > 0) {
    mkdirSync(path.dirname(PUBLISHED_HARVEST_ROWS), { recursive: true });
    writeFileSync(
      PUBLISHED_HARVEST_ROWS,
      `${harvest.rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
    );
  }

  console.log(
    `uk price bundle: ${rows.length} row(s) over ${manifest.counts.venues} venue(s)`,
  );
  for (const note of manifest.notes) console.log(`  ${note}`);
  console.log(`  standings: ${JSON.stringify(byStanding)}`);
}

if (isDirectRun) main().catch((error) => { console.error(error); process.exitCode = 1; });
