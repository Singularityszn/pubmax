#!/usr/bin/env node
// The estimate engine is imported here deliberately, and this script is named in
// lib/priceAuthorityLint.mjs for it: the bundle PRESENTS an
// estimate as an estimate, which is exactly the exception that list exists for.
import { LISTING_PACKS, readListingPacks } from "./lib/listingPacks.mjs";
import { publishedOsmName } from "./lib/reviewedOsmNames.mjs";
import { reviewedVenueId } from "@/lib/reviewedSeparatePubs.mjs";
import { listedMapDrinkCoverageRows } from "@/lib/listedMapDrinkCoverage";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  bundleDrinkFieldsFromPrintedName,
  listingBundleDrinkFields,
} from "@/lib/bundleDrinkFields";
import {
  addBarMenuIdentities, addReviewedTwinOwners, baseRefForPrice, ownBarDrinksMenu,
  redrawnBasePub, REDRAWN_PUB_METERS, ukBaseVenueId,
} from "./lib/ukBasePriceOwners.mjs";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { isDemoDrinkProvenance } from "@/lib/drinks";
import { PINT_PAGES } from "@/lib/harvest/pintPageListings";
import { archiveListings, isArchivedPint, PINT_PRICE_ARCHIVE } from "@/lib/harvest/pintPriceArchive";
import { isReviewedGapRead } from "@/lib/harvest/listingPackRows";
import { GUINNDEX_SOURCE_ID } from "@/lib/harvest/guinndex";
import { PUBWATCH_SOURCE_ID } from "@/lib/harvest/pubwatch";
import {
  harvestSource,
  isHarvestableDrinkUpdateUrl,
} from "@/lib/harvest/sourcePolicy";
import { pageNamesAnotherBranch } from "@/lib/harvest/ukPriceCrawl";
import { ESTIMATE_DRINK_CATEGORIES, estimateForPub } from "@/lib/priceEstimate";
import { removeRepeatedMenuReadings } from "@/lib/harvest/menuReadingPairs";
import { normalizeSiteHarvestLedgerRow, REGION_HARVEST_FILES } from "@/lib/siteHarvestLedgerCore";
import { estimateBaselines } from "@/lib/priceEstimateBaselines";
import { loadUkEstimateModel } from "./lib/loadUkEstimateModel.mjs";
import { newestVenuePints } from "@/lib/newestBeerPrice";
import { buildSlimPriceEvidence } from "./lib/slimPriceEvidence.mjs";
import { buildClock } from "./lib/buildClock.mjs";
import { beerBoardServings, datedListing, ownReadingDays, ownReadingKey, pinnedReadingKeys, pricesAPin, recordDatedPin } from "./lib/ownReadings.mjs";
import { listingUrlReader, listingPredatesOperator } from "./lib/listingEligibility.mjs";
import { CITIES } from "./fetch_city_osm_pubs.mjs";
import {
  bundleRowSupersedes,
  isCategoryQuarantined,
  isValidUkPriceBundleRow,
  ukPriceBundleCollectKey,
  ukPriceBundleStorageRow,
  UK_PRICE_BUNDLE_VERSION,
} from "@/lib/ukPriceBundle";
import { packUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { stableVenueIdFromKey } from "@/lib/venues";
import { boroughLookup } from "./lib/boroughFromPoint.mjs";
import { isLondonPintFinderPrice, isMenuOnlyDirectoryDrink, isNamedDirectoryPint } from "@/lib/branchPriceSource";
import { resolvePubWatchListing, pubWatchMenuFields } from "./lib/pubWatchListing.mjs";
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
const REGION_HARVEST_PATHS = REGION_HARVEST_FILES.map((file) => path.join(ROOT, "data/uk_prices", file));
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

/**
 * The venue each harvested ref is served as: its curated owner, and for a ref
 * that left the base layer, whatever serves the pub it was redrawn as, so a
 * price read before the redraw stays on the pub it was read for.
 */
export function siteHarvestOwners(harvestRows, pubs, owners, served = new Set(pubs.map((pub) => pub.ref))) {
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

// The builder and publication replay must match a building to the same pub.
export function siteHarvestContext(harvestRows, pubs, owners, snapshotPubs, drinkVenues = []) {
  const pubIdentities = osmPubIdentities(snapshotPubs);
  const servedRefs = new Set(pubs.map((pub) => pub.ref));
  addReviewedTwinOwners(owners, servedRefs, snapshotPubs, pubIdentities);
  addBarMenuIdentities(drinkVenues, servedRefs, pubIdentities);
  return { owners: siteHarvestOwners(harvestRows, pubs, owners, servedRefs), servedRefs, pubIdentities };
}

/** The site-harvest rows, preferring the live ledger and falling back to the published copy. */
function siteHarvestRows() {
  const file = existsSync(HARVEST_LEDGER_ROWS)
    ? HARVEST_LEDGER_ROWS
    : PUBLISHED_HARVEST_ROWS;
  if (!existsSync(file)) return { rows: [], from: null };
  return { rows: jsonLines(file), from: path.relative(ROOT, file) };
}

/** A standalone replay fixture may have no reviewed repeats. Both builders use its own receipts. */
export function reconcilePrintedMenuReadings(held) {
  const file = path.join(ROOT, "data/uk_prices/reviewed_menu_readings.json");
  if (existsSync(file)) removeRepeatedMenuReadings(held, read(file));
}

/** Every region scrape pack's rows, in file order. */
export function regionHarvestRows() {
  return REGION_HARVEST_PATHS.filter((file) => existsSync(file)).flatMap((file) => jsonLines(file));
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

/** The rows kept so far, by collect key, and the one way a row joins them. */
function rowHolder(report, now) {
  const held = new Map();

  // ONE ROW PER PUB, DRINK AND LANE, by `bundleRowSupersedes`: the freshest
  // reading first, and the dearer figure on a tie of dates. Cheapest-wins
  // across two readings publishes LAST YEAR'S price the moment a pub puts a
  // figure up. The reader still picks the cheapest of DIFFERENT drinks.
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
    if (row.menuOnly && (row.publisher === PINT_PAGES.publisher || isLondonPintFinderPrice(row)) && held.has(key)) return;
    if (!bundleRowSupersedes(row, held.get(key), now)) return;
    held.set(key, row);
  };
  return { held, push };
}

/** Lane 1: the pub's own site, read by scripts/harvest/uk-prices, and the region scrape packs. */
function addOwnSiteLane(held, push, report) {
  const harvest = siteHarvestRows();
  const regionRows = regionHarvestRows();
  const laneOneRows = [...harvest.rows, ...regionRows];
  const pubs = basePubs();
  const owners = curatedOwners(pubs);
  const snapshotPubs = osmSnapshotPubs();
  const drinkVenues = read(OSM_DRINK_VENUES).venues ?? [];
  const context = siteHarvestContext(laneOneRows, pubs, owners, snapshotPubs, drinkVenues);
  addSiteHarvestRows(laneOneRows, {
    ...context,
    push,
    report,
    boundaries: existsSync(BOUNDARIES) ? read(BOUNDARIES) : null,
    venueAliases: existsSync(VENUE_ALIASES) ? read(VENUE_ALIASES).aliases ?? {} : {},
  });
  reconcilePrintedMenuReadings(held);
  return { harvest, regionRows, owners, snapshotPubs, drinkVenues, servedRefs: context.servedRefs };
}

/** Lane 1 on its own, for the ledger audit. No later lane replaces one of its rows: the lane is in the key. */
export function ownSiteLaneRows(report, computedAt) {
  const { held, push } = rowHolder(report, Date.parse(computedAt));
  addOwnSiteLane(held, push, report);
  return [...held.values()];
}

/** Every lane's rows, gathered once, with the drops counted into `report`. */
async function collectRows(report, computedAt) {
  const now = Date.parse(computedAt);
  const notes = [];
  const { held, push } = rowHolder(report, now);

  const { harvest, regionRows, owners, snapshotPubs, drinkVenues, servedRefs } = addOwnSiteLane(held, push, report);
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
  const listingPacks = readListingPacks();
  listingPacks.push({ listing: PINT_PRICE_ARCHIVE, rows: archiveListings(snapshotPubs, drinkVenues) });
  const { leftDays, readings } = venueDetails();
  const curated = curatedBaseline(undefined, readings, now);
  addListingSiteRows(listingPacks, {
    owners,
    servedRefs,
    venueAliases: existsSync(VENUE_ALIASES) ? read(VENUE_ALIASES).aliases ?? {} : {},
    baselineDays: ownReadingDays(held.values(), curated.days),
    beerBoards: beerBoardServings(held.values(), curated.days),
    pinnedKeys: pinnedReadingKeys(held.values(), curated.pinned),
    leftDays,
    pubIdentities: osmPubIdentities(drinkVenues),
    push,
    report,
  });
  for (const { listing, rows } of listingPacks) {
    notes.push(`listing-site: ${rows.length} ${listing.publisher} row(s) considered`);
  }

  // --- lane 4: the modelled figures, labelled as modelled ------------------
  const model = await loadUkEstimateModel(ROOT, { bundleRows: [...held.values()].filter((row) => !row.menuOnly), computedAt });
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
function londonBasePlace(venueId, row, drinkFields, findBorough) {
  if (!findBorough || !venueId.startsWith("venue-uk-") || !drinkFields.drinkSubtype) return {};
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  const londonBorough = findBorough(lat, lng);
  return londonBorough ? { lat, lng, londonBorough } : {};
}

/** Every pub in the committed OSM snapshot, read once. */
function osmSnapshotPubs() {
  const snapshot = read(OSM_PUBS);
  return Array.isArray(snapshot) ? snapshot : (snapshot.pubs ?? []);
}

/**
 * What each snapshot pub states about itself that a branch URL could name it
 * by, keyed by OSM id. Location also guards reviewed PubWatch redraws.
 */
export function osmPubIdentities(snapshotPubs) {
  const identities = new Map();
  for (const pub of snapshotPubs) {
    if (typeof pub?.osmId !== "string") continue;
    identities.set(pub.osmId, {
      name: pub.name ?? null,
      lat: pub.lat,
      lng: pub.lng,
      postcode: pub.postcode,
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
  if (ownBarDrinksMenu(row, snapshot.bar)) return false;
  // A merged building can use the surviving pub’s exact URL, never a
  // sibling URL or a branch name inferred from the town.
  const identity = snapshot.twinWebsite === row.sourceUrl && row.venueId === ukBaseVenueId(row.osmId)
    ? { ...snapshot, website: snapshot.twinWebsite } : snapshot;
  const identities = [{ ...identity, name: row.name ?? null }];
  if (typeof snapshot.name === "string" && snapshot.name !== row.name) identities.push(snapshot);
  return identities.every((identity) => pageNamesAnotherBranch(row.sourceUrl, identity));
}

/**
 * A stored row keeps the curated venue it was read for. When a review has since
 * found that venue and the row's OSM pub to be two pubs, the price is the OSM pub's.
 */
function withReviewedVenue(row, venueAliases) {
  const { osmId, venueId } = row;
  if (!osmId || typeof venueId !== "string" || venueId.startsWith("venue-uk-")) return row;
  return reviewedVenueId(osmId, venueAliases[venueId] ?? venueId) ? row : { ...row, venueId: ukBaseVenueId(osmId) };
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
  const findBorough = boundaries ? boroughLookup(boundaries) : null;
  const subtypeCache = new Map();
  // A menu may have hundreds of prices. Only the URL decision is shared.
  const checkedUrls = new Map();
  for (const ledgerRow of harvestRows) {
    const row = withReviewedVenue(normalizeSiteHarvestLedgerRow(ledgerRow), venueAliases);
    const url = row.sourceUrl ?? "";
    if (!checkedUrls.has(url)) checkedUrls.set(url, isHarvestableDrinkUpdateUrl(url));
    if (!checkedUrls.get(url)) {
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
      subtypeCache,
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
      ...(row.menuOnly !== undefined ? { menuOnly: row.menuOnly } : {}),
      ...drinkFields,
      ...londonBasePlace(venueId, row, drinkFields, findBorough),
    });
  }
}

function venueDetails() {
  if (!existsSync(VENUE_DETAILS)) {
    throw new Error(`${path.relative(ROOT, VENUE_DETAILS)} is missing: run npm run build:venue-details first`);
  }
  const leftDays = new Map();
  const readings = new Map();
  for (const line of readFileSync(VENUE_DETAILS, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const detail = JSON.parse(line);
    if (!Array.isArray(detail?.rows) || typeof detail.id !== "string") continue;
    readings.set(detail.id, detail.rows);
    for (const row of detail.rows) {
      const day = row?.price_superseded?.left_on;
      if (typeof day === "string" && !(leftDays.get(detail.id) >= day)) leftDays.set(detail.id, day);
    }
  }
  return { leftDays, readings };
}

// Reconstruct the original reading that the map replaced with a bundle price.
// The current menu and listing rows contribute separately, with their own measures.
function independentPint(pin, readings, now) {
  if (!pin?.bundlePint) return pin;
  const prices = newestVenuePints(readings.get(pin.id) ?? [], pin.kind, now);
  const cheapestPrice = Math.min(...prices.map((row) => row.price_gbp).filter(Number.isFinite));
  if (!Number.isFinite(cheapestPrice)) return null;
  return { id: pin.id, cheapestPrice, ...buildSlimPriceEvidence(prices, cheapestPrice) };
}

/** Only independent London readings can set a baseline for the next build. */
function curatedBaseline(slimRows, readings, now) {
  const rows = slimRows ?? (existsSync(LONDON_SLIM) ? read(LONDON_SLIM).rows : []);
  // The independent London dataset is also labelled Pint Prices. The
  // bundlePint flag above already separates page imports from that baseline.
  const listingPublishers = new Set(LISTING_PACKS.filter(({ listing }) => listing !== PINT_PAGES)
    .map(({ listing }) => listing.publisher));
  const days = new Map();
  const pinned = new Set();
  for (const pin of Array.isArray(rows) ? rows : []) {
    const row = independentPint(pin, readings, now);
    if (typeof row?.id === "string" && typeof row.priceObservedAt === "string" && !listingPublishers.has(row.priceSource)) {
      const key = ownReadingKey(row.id, "beer");
      days.set(key, row.priceObservedAt.slice(0, 10));
      if (comparablePint(row) !== null) pinned.add(key);
    }
  }
  return { days, pinned };
}

export const curatedBaselineDays = (rows, readings = new Map()) => curatedBaseline(rows, readings, buildClock().getTime()).days;

const UNSOURCED_READ_DATED = new Set(["crowdsourced", null]);

/**
 * Lane three: third parties' price listings, such as the Guinndex UK, given as
 * `{ listing, rows }` per pack.
 *
 * THE REGISTRY STILL BINDS. A row reaches the bundle only while the listing's
 * registry row allows reading and its page sits on that row's own host. A row
 * names its drink category, and a Guinndex row, which names none, is beer.
 * A PRICE ON RECORD THAT IS NEWER WINS. A row older than the day the pub's own
 * prices of the same drink category were last read (`ownReadingDays`) is
 * dropped. A partial list of rotating or featured beers can keep missing
 * named servings on the menu only. A newer wine read never drops an older pint.
 * A READ DAY ONLY FILLS A GAP. A row dated by our read of the page
 * (`dateBasis: "read"`) waits until every pack is in, and prices the pub only
 * when no price on record (`pinnedKeys`) or dated pack row could already price
 * its map pin: a live pint. A bottle or an unserved line never blocks it.
 * A read-dated row whose `priceSource` is crowdsourced or names none has no
 * dated evidence on the page, so it is dropped (`droppedReadDatedUnsourced`),
 * unless it is a reviewed Guinndex gap read (`isReviewedGapRead`), which comes
 * last and fills only a pint that nothing else prices.
 */
export function addListingSiteRows(
  packs,
  { listing, owners, servedRefs, venueAliases = {}, baselineDays = new Map(), beerBoards = new Map(), pinnedKeys = new Set(), pubIdentities = new Map(), leftDays = new Map(), push, report },
) {
  if (listing) packs = [{ listing, rows: packs }];
  const subtypeCache = new Map();
  const priced = new Set(pinnedKeys);
  const exchangeOnly = new Set();
  const readDated = [];
  for (const { listing, rows } of packs) {
    const source = listing === PINT_PRICE_ARCHIVE ? PINT_PRICE_ARCHIVE : harvestSource(listing.sourceId);
    const readUrl = listingUrlReader(source, isHarvestableDrinkUpdateUrl);
    for (const listedRow of rows) {
      const row = withReviewedVenue(listedRow, venueAliases);
      if (listing === PINT_PRICE_ARCHIVE && !isArchivedPint(row)) continue;
      const url = readUrl(row);
      if (!url) {
        report.droppedRefusedHost += 1;
        continue;
      }
      const baseRef = baseRefForPrice(row.venueId);
      let ownedId = row.venueId;
      if (listing.sourceId === PUBWATCH_SOURCE_ID) {
        const { ref, refusal } = resolvePubWatchListing(url.pathname, baseRef, {
          servedRefs, owners, pubIdentities, radius: REDRAWN_PUB_METERS,
        });
        if (refusal) {
          report[refusal] = (report[refusal] ?? 0) + 1;
          continue;
        }
        ownedId = owners.get(ref) ?? `venue-uk-${ref}`;
      } else if (owners.has(baseRef)) {
        ownedId = owners.get(baseRef);
      } else if (baseRef && servedRefs.size > 0 && !servedRefs.has(baseRef)) {
        report.droppedUnresolvedVenue += 1;
        continue;
      }
      const venueId = venueAliases[ownedId] ?? ownedId;
      if (typeof venueId !== "string" || venueId.length === 0) {
        report.droppedUnresolvedVenue += 1;
        continue;
      }
      if (listingPredatesOperator(row, url, leftDays.get(venueId))) {
        report.droppedBeforeOperatorChange = (report.droppedBeforeOperatorChange ?? 0) + 1;
        continue;
      }
      const category = normalizeSiteHarvestLedgerRow({ category: typeof row.category === "string" ? row.category : "beer", drinkLabel: row.drinkLabel }).category;
      const bundleRow = {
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
        ...pubWatchMenuFields(row), ...listingBundleDrinkFields(row, category, subtypeCache),
      };
      if (isMenuOnlyDirectoryDrink(bundleRow, row.additional)) bundleRow.menuOnly = true;
      if (row.dateBasis === "read") {
        readDated.push({ bundleRow, row, sourceId: listing.sourceId });
        continue;
      }
      const dated = datedListing(bundleRow, listing.sourceId, row.previousSnapshot, baselineDays, beerBoards);
      if (!dated) {
        report.droppedOlderThanOnRecord += 1;
        continue;
      }
      push(dated);
      recordDatedPin(dated, listing.sourceId, priced, exchangeOnly);
    }
  }
  fillUnpricedGaps(readDated, priced, exchangeOnly, push, report);
}

/** Fill each unpinned pub and category from named-source read-dated rows, then from reviewed Guinndex gap reads. */
function fillUnpricedGaps(readDated, priced, exchangeOnly, push, report) {
  const gapReads = [];
  const readPins = new Set();
  const fill = (bundleRow, isPinned) => {
    const key = ownReadingKey(bundleRow.venueId, bundleRow.category);
    if (isPinned(key)) {
      report.droppedReadDatedOnPriced = (report.droppedReadDatedOnPriced ?? 0) + 1;
      return;
    }
    push(bundleRow);
    if (pricesAPin(bundleRow)) readPins.add(key);
  };
  for (const { bundleRow, row, sourceId } of readDated) {
    // A named extra drink from a public pub page can appear on the menu
    // without replacing the dated pint or contributing to estimates.
    if (sourceId === "london-pint-finder" && isLondonPintFinderPrice(bundleRow)) {
      const key = ownReadingKey(bundleRow.venueId, bundleRow.category);
      if (bundleRow.menuOnly || priced.has(key) || readPins.has(key)) push({ ...bundleRow, menuOnly: true });
      else fill(bundleRow, () => false);
    } else if (sourceId === PINT_PAGES.sourceId && row.priceSource === PINT_PAGES.publisher &&
        (row.additional || (bundleRow.category === "beer" && priced.has(ownReadingKey(bundleRow.venueId, "beer"))))) {
      push({ ...bundleRow, menuOnly: true });
    } else if (sourceId === GUINNDEX_SOURCE_ID && isReviewedGapRead(row)) gapReads.push(bundleRow);
    else if (UNSOURCED_READ_DATED.has(row.priceSource ?? null)) report.droppedReadDatedUnsourced = (report.droppedReadDatedUnsourced ?? 0) + 1;
    else if (sourceId === GUINNDEX_SOURCE_ID && isNamedDirectoryPint(bundleRow) &&
        exchangeOnly.has(ownReadingKey(bundleRow.venueId, bundleRow.category))) {
      push({ ...bundleRow, menuOnly: true });
    } else fill(bundleRow, (key) => priced.has(key));
  }
  for (const bundleRow of gapReads) fill(bundleRow, (key) => priced.has(key) || readPins.has(key));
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
  const findBorough = existsSync(BOUNDARIES) ? boroughLookup(read(BOUNDARIES)) : null;
  const servesCocktails = cocktailVenueIds();
  for (const pub of pubs) {
    const baseId = ukBaseVenueId(pub.osmId);
    const osmRef = baseRefForPrice(baseId);
    const venueId = pub.id ?? (owners.get(osmRef) || baseId);
    if (!venueId) continue;
    const boroughName = findBorough?.(pub.lat, pub.lng);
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
        name: publishedOsmName(pub) || null,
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
    droppedReadDatedOnPriced: 0,
    droppedReadDatedUnsourced: 0,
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
      `dropped: ${report.droppedRefusedHost} on a host refused on permission, ${report.droppedOtherBranch} read off another branch's page, ${report.droppedUnnamed} PubWatch row(s) held without an OSM name, ${report.droppedDemoFixture} demo fixture(s), ${report.droppedUnresolvedVenue} with no resolvable venue, ${report.droppedInvalidRow} failing the row shape, ${report.droppedCategoryContradiction} evidenced category contradiction(s), ${report.droppedOlderThanOnRecord} listing(s) older than the price on record, ${report.droppedBeforeOperatorChange} listing(s) from before an operator change, ${report.droppedReadDatedOnPriced} read-dated listing(s) on a pub already priced, ${report.droppedReadDatedUnsourced} read-dated listing(s) with a crowdsourced or unnamed price source`,
    ],
  };

  if (DRY_RUN) {
    console.log(JSON.stringify(manifest, null, 2));
    return;
  }

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(path.join(OUT_DIR, "rows.json"), `${JSON.stringify(packUkPriceBundleRows(rows.map(ukPriceBundleStorageRow)))}\n`);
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
