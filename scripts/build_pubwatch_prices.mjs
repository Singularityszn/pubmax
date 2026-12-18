#!/usr/bin/env node
// Drink prices from PubWatch UK's venue pages, matched to PubMaxx pubs.
//
//   npm run build:pubwatch-prices -- --collect     read the site, then build
//   npm run build:pubwatch-prices                  build from the cache only
//   --pack south-scotland-wales                     another pack in PUBWATCH_PACKS (default london)
//   --pack north-midlands                          another pack in PUBWATCH_PACKS (default london)
//   npm run build:pubwatch-prices -- --recheck     reread the committed pack's rows
//
// THE REGISTRY IS THE PERMISSION. Every URL comes from `openDataSourceUrl` with
// the `pubwatch-uk` row (lib/harvest/sourceRegistry.ts), so no URL here names a
// host. The row's delay sets the pace, one session, redirects refused. A 403, a
// 429 or a page that is not HTML stops the run without replacing the price pack.
// Earlier cache writes remain, and a rerun reads only the pages still missing.
//
// THE PAGE NAMES THE PUB. A venue path ends in the pub's OSM reference,
// and the bundle builder resolves `venue-uk-<ref>` to the PubMaxx venue that
// serves it. The reference is the location. The page's pub name must also
// agree with the OSM name at that reference (data/osm/uk), because a renamed
// business keeps its OSM element. A name alone never picks a pub.
//
// FACTS ONLY. The caches named in the registry are never committed. They keep
// each page's priced-row facts and the read time. The pack's committed
// file holds the price, the stamped day, the drink, the
// measure, the PubWatch page and the venue. A price without its own dated stamp
// is skipped (lib/harvest/pubwatch.ts).

import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  PUBWATCH_PACKS,
  PUBWATCH_PUBLISHER,
  PUBWATCH_SOURCE_ID,
  pubWatchPageNamesPub,
  publishablePubWatchRows,
  pubWatchPriceRows,
  pubWatchVenueRef,
  readPubWatchVenue,
} from "@/lib/harvest/pubwatch";
import { harvestSource, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { CONTACT_EMAIL } from "../lib/siteContact.mjs";

const ROOT = process.cwd();
const packArg = process.argv.indexOf("--pack");
const PACK = packArg === -1 ? "london" : process.argv[packArg + 1];
if (!Object.hasOwn(PUBWATCH_PACKS, PACK)) throw new Error(`Unknown --pack ${PACK}: use ${Object.keys(PUBWATCH_PACKS).join(", ")}`);
const OUT_FILE = path.join(ROOT, PUBWATCH_PACKS[PACK].file);
const CACHE_DIR = path.join(ROOT, PACK === "london" ? "data-harvest/pubwatch" : `data-harvest/pubwatch-${PACK}`);
const OSM_DRINK_VENUES = path.join(ROOT, "data/osm/uk/uk_osm_venues_drink.json");
const OSM_TYPE_PREFIX = { node: "n", way: "w", relation: "r" };
const USER_AGENT = `PUBMAXX/1 (+https://pubmaxxing.com; contact ${CONTACT_EMAIL})`;

class StopRun extends Error {}

function createSession(gapMs) {
  let last = 0;
  let requests = 0;
  return {
    get requests() {
      return requests;
    },
    async get(pathname) {
      const url = openDataSourceUrl(PUBWATCH_SOURCE_ID, pathname);
      const wait = last + gapMs - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      last = Date.now();
      requests += 1;
      const response = await fetch(url.href, { redirect: "error", headers: { "user-agent": USER_AGENT } });
      if (response.status === 403 || response.status === 429) {
        throw new StopRun(`HTTP ${response.status} on ${url.pathname} after ${requests} request(s): stopping`);
      }
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`HTTP ${response.status} on ${url.pathname}`);
      const type = response.headers.get("content-type") ?? "";
      const body = await response.text();
      if (!/xml|html/.test(type) || /cf-chl|challenge-platform/.test(body)) {
        throw new StopRun(`${url.pathname} answered ${type || "no content type"} or a challenge: stopping`);
      }
      return body;
    },
  };
}

const cacheFile = (ref) => path.join(CACHE_DIR, `${ref}.json`);

/** The venue paths in the pack's regions that the sitemap lists, keyed by OSM reference. */
export function packVenuePaths(sitemap, pack = "london") {
  const paths = new Map();
  for (const match of String(sitemap).matchAll(/<loc>([^<]+)<\/loc>/g)) {
    let pathname;
    try {
      pathname = new URL(match[1]).pathname;
    } catch {
      continue;
    }
    const ref = pubWatchVenueRef(pathname, pack);
    if (ref && !paths.has(ref)) paths.set(ref, pathname);
  }
  return paths;
}

async function collect(log) {
  const source = harvestSource(PUBWATCH_SOURCE_ID);
  const session = createSession((source?.crawlDelaySeconds ?? 1) * 1000);
  const venues = packVenuePaths((await session.get("/sitemap.xml")) ?? "", PACK);
  if (venues.size === 0) throw new StopRun(`The sitemap listed no ${PACK} venue pages: stopping`);
  mkdirSync(CACHE_DIR, { recursive: true });
  const progressFile = path.join(CACHE_DIR, "progress.json");
  const completed = new Set(existsSync(progressFile) ? JSON.parse(readFileSync(progressFile, "utf8")) : []);
  let read = 0;
  let missing = 0;
  for (const [ref, pathname] of venues) {
    if (completed.has(ref)) continue;
    const html = await session.get(pathname);
    if (html === null) {
      missing += 1;
      if (existsSync(cacheFile(ref))) unlinkSync(cacheFile(ref));
      completed.add(ref);
      writeFileSync(progressFile, JSON.stringify([...completed]));
      continue;
    }
    const facts = { path: pathname, readAt: new Date().toISOString(), rows: pubWatchPriceRows(html) };
    writeFileSync(cacheFile(ref), `${JSON.stringify(facts)}\n`);
    completed.add(ref);
    writeFileSync(progressFile, JSON.stringify([...completed]));
    read += 1;
    if (read % 100 === 0) log(`${read} venue page(s) read (${session.requests} requests so far)`);
  }
  for (const file of readdirSync(CACHE_DIR)) {
    if (file !== "progress.json" && file.endsWith(".json") && !venues.has(file.slice(0, -".json".length))) {
      unlinkSync(path.join(CACHE_DIR, file));
    }
  }
  unlinkSync(progressFile);
  return { listed: venues.size, read, missing, requests: session.requests };
}

/** The price pack the cached pages support. */
export function buildPubWatchPack(cached, origin, pack = "london", osmPubs = new Map()) {
  const rows = [];
  let readAt = "";
  let pagesRead = 0;
  let pricedPages = 0;
  let droppedUnnamed = 0;
  for (const { ref, facts } of cached) {
    if (typeof facts?.path !== "string" || typeof facts.readAt !== "string" || !Array.isArray(facts.rows)) continue;
    const pageRef = pubWatchVenueRef(facts.path, pack);
    if (pageRef === null) continue;
    pagesRead += 1;
    if (pageRef !== ref) continue;
    const pub = osmPubs.get(ref);
    const osmName = typeof pub === "string" ? pub : pub?.name;
    if (typeof osmName !== "string" || !osmName.trim()) {
      droppedUnnamed += 1;
      continue;
    }
    if (!pubWatchPageNamesPub(facts.path, osmName, typeof pub === "string" ? undefined : pub)) continue;
    if (facts.readAt > readAt) readAt = facts.readAt;
    const observations = readPubWatchVenue(facts.rows, facts.readAt);
    if (observations.length > 0) pricedPages += 1;
    const sourceUrl = new URL(facts.path, origin).href;
    for (const observation of observations) rows.push({ venueId: `venue-uk-${ref}`, sourceUrl, ...observation });
  }
  rows.sort((a, b) => a.venueId.localeCompare(b.venueId) || a.category.localeCompare(b.category) || a.drinkLabel.localeCompare(b.drinkLabel));
  return {
    source: PUBWATCH_PUBLISHER,
    sourceId: PUBWATCH_SOURCE_ID,
    readAt,
    counts: { pagesRead, pricedPages, droppedUnnamed, rows: rows.length },
    rows,
  };
}

/**
 * The committed pack with the reading rules applied again to its own rows. It
 * reads nothing, so a rule change reaches the pack when no cache is present.
 * A fact the pack never kept, such as a wine's colour, waits for a collect.
 */
export function recheckPubWatchPack(pack) {
  const rows = publishablePubWatchRows(Array.isArray(pack?.rows) ? pack.rows : []);
  return {
    ...pack,
    counts: { ...pack.counts, pricedPages: new Set(rows.map((row) => row.sourceUrl)).size, rows: rows.length },
    rows,
  };
}

async function main() {
  const log = (line) => console.log(`[pubwatch] ${line}`);
  if (process.argv.includes("--recheck")) {
    const pack = recheckPubWatchPack(JSON.parse(readFileSync(OUT_FILE, "utf8")));
    writeFileSync(OUT_FILE, `${JSON.stringify(pack, null, 2)}\n`);
    log(`${pack.rows.length} row(s) kept in ${path.relative(ROOT, OUT_FILE)}`);
    return;
  }
  if (process.argv.includes("--collect")) {
    try {
      log(JSON.stringify(await collect(log)));
    } catch (error) {
      if (error instanceof StopRun) {
        console.error(`[pubwatch] ${error.message}. The price pack was not written.`);
        process.exit(1);
      }
      throw error;
    }
  }
  if (!existsSync(CACHE_DIR)) throw new Error(`No cache at ${path.relative(ROOT, CACHE_DIR)}: run with --collect first`);
  const cached = readdirSync(CACHE_DIR)
    .filter((file) => file.endsWith(".json") && file !== "progress.json")
    .map((file) => ({ ref: file.slice(0, -".json".length), facts: JSON.parse(readFileSync(path.join(CACHE_DIR, file), "utf8")) }));
  const osmPubs = new Map(
    JSON.parse(readFileSync(OSM_DRINK_VENUES, "utf8")).venues.map(({ osmId, name, address, website }) => {
      const [type, id] = osmId.split("/");
      return [`${OSM_TYPE_PREFIX[type]}${id}`, { name, address, website }];
    }),
  );
  const pack = buildPubWatchPack(cached, openDataSourceUrl(PUBWATCH_SOURCE_ID, "/").origin, PACK, osmPubs);
  if (pack.rows.length === 0) throw new Error("The cache supports no dated price: the price pack was left unchanged");
  writeFileSync(OUT_FILE, `${JSON.stringify(pack, null, 2)}\n`);
  log(`${pack.rows.length} row(s) from ${pack.counts.pricedPages} priced page(s), ${pack.counts.droppedUnnamed} held without an OSM name, written to ${path.relative(ROOT, OUT_FILE)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
