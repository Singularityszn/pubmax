#!/usr/bin/env node
// Pint prices from Cheapest Pint's public pub pages, matched to PubMaxx pubs.
//
//   npm run build:cheapestpint-prices -- --collect     read the site, then build
//   npm run build:cheapestpint-prices                  build from the cache only
//
// THE REGISTRY IS THE PERMISSION. Every URL comes from `openDataSourceUrl` with
// the `cheapestpint-uk` row (lib/harvest/sourceRegistry.ts), so no URL here
// names a host. The site is a client-rendered app, so it is read as a visitor
// reads it: a local Chrome opens the map and the pub pages. Nothing calls the
// site's data API. The row's delay sets the pace between page loads.
//
// THE MAP LISTS THE PUBS. The sitemap names no pub page. The map's pins do: the
// collector zooms into each pin cluster until every pin is one pub, and keeps
// the pin's pub page path. Then it renders each pub page and keeps what the page
// states: its name, address and point (JSON-LD), and each printed price row.
//
// THE PAGE DOES NOT NAME AN OSM PUB. A pub is matched to a PubMaxx venue by its
// point, its name and its postcode district (`matchGuinndexPub`). A pub that
// matches no venue, or two, is held back and counted.
//
// FACTS ONLY. The cache in data-harvest/cheapestpint is never committed. The
// committed file, data/uk_prices/cheapestpint.json, holds the price, the oldest
// day the printed age can mean, the drink, the measure, the page and the venue.
// A price without its own printed age is skipped (lib/harvest/cheapestPint.ts).

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { CHEAPEST_PINT_PUBLISHER } from "../lib/areaEstimateSamples.mjs";
import {
  CHEAPEST_PINT_SOURCE_ID,
  cheapestPintPubPath,
  readCheapestPintPub,
} from "@/lib/harvest/cheapestPint";
import { harvestSource, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { baseRowsFromShards, indexCandidates, matchGuinndexPub, venueCandidates } from "./build_guinndex_prices.mjs";

const ROOT = process.cwd();
const OUT_FILE = path.join(ROOT, "data/uk_prices/cheapestpint.json");
const CACHE_DIR = path.join(ROOT, "data-harvest/cheapestpint");
const PUBS_FILE = path.join(CACHE_DIR, "pubs.json");
const PAGES_DIR = path.join(CACHE_DIR, "pages");
const LONDON_SLIM = path.join(ROOT, "public/data/venues_slim.json");

/** The whole UK, as the map's first view. */
const UK_VIEW = { lat: 54.6, lng: -3.4, span: 12 };
/** A cluster still standing at this span is pubs on one spot; its pins are read as they are. */
const MIN_SPAN = 0.0015;

/**
 * Pages whose prices belong to an operator that has left the pub. A UK base pub
 * carries no `price_superseded` marker, so the page is held back here.
 */
const EXCLUDED_PAGES = new Map([
  [
    "/pub/the-savoy-(wetherspoon),-swindon,-sn1-1jl,-uk",
    {
      reason: "Operator left: Wetherspoon last traded on 8 Nov 2026",
      source: "https://www.swindonadvertiser.co.uk/news/26688113.swindon-wetherspoons-pub-confirms-exact-date-closure/",
      recordedOn: "2026-12-06",
    },
  ],
]);

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class StopRun extends Error {}

/** Fetch each navigation redirect only after the registry allows its destination. */
export async function routeCheapestPintNavigation(route) {
  try {
    let url = openDataSourceUrl(CHEAPEST_PINT_SOURCE_ID, route.request().url());
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      const response = await route.fetch({ url: url.href, maxRedirects: 0 });
      if (response.status() < 300 || response.status() >= 400) {
        await route.fulfill({ response });
        return;
      }
      const location = response.headers().location;
      if (!location || redirects === 5) break;
      url = openDataSourceUrl(CHEAPEST_PINT_SOURCE_ID, new URL(location, url).href);
    }
  } catch {
    // Refused destinations and network failures stop the navigation.
  }
  await route.abort();
}

// --- reading the site --------------------------------------------------------

/** The pins in view once the map has stopped changing: one pub, or a cluster and its size. */
async function pinsAt(page, view, gapMs) {
  await page.evaluate(({ lat, lng, span }) => {
    const map = window.mapkit.maps[0];
    map.region = new window.mapkit.CoordinateRegion(new window.mapkit.Coordinate(lat, lng), new window.mapkit.CoordinateSpan(span, span));
  }, view);
  const readPins = () =>
    page.evaluate(() =>
      window.mapkit.maps[0].annotations.map((pin) => ({
        id: pin.data?.pub?.id ?? null,
        count: Number(pin.data?.__count ?? 1),
        lat: pin.coordinate.latitude,
        lng: pin.coordinate.longitude,
      })),
    );
  let pins = [];
  let signature = "";
  for (let settled = 0; settled < 2; ) {
    await sleep(gapMs);
    pins = await readPins();
    const next = pins.map((pin) => `${pin.id}:${pin.count}`).sort().join("|");
    settled = next === signature ? settled + 1 : 0;
    signature = next;
  }
  return pins;
}

/** Every pub page path the map's pins lead to. */
async function listPubs(page, gapMs, log) {
  await page.goto(openDataSourceUrl(CHEAPEST_PINT_SOURCE_ID, "/").href, { waitUntil: "domcontentloaded" });
  // MapKit's `maps` getter throws until the map library has loaded.
  await page.waitForFunction(
    () => {
      try {
        return Boolean(window.mapkit?.maps?.[0]);
      } catch {
        return false;
      }
    },
    null,
    { timeout: 60_000 },
  );
  const pubs = new Map();
  const queue = [UK_VIEW];
  // A cluster is zoomed into once per grid cell of the next span, so two views
  // that both show it do not read the same ground twice.
  const queued = new Set();
  let views = 0;
  let total = null;
  let stacked = 0;
  while (queue.length > 0) {
    const view = queue.shift();
    const pins = await pinsAt(page, view, gapMs);
    views += 1;
    if (total === null) total = pins.reduce((sum, pin) => sum + pin.count, 0);
    for (const pin of pins) {
      const pathname = cheapestPintPubPath(pin.id);
      if (pin.count <= 1 || view.span <= MIN_SPAN) {
        if (pathname && !pubs.has(pathname)) pubs.set(pathname, { lat: pin.lat, lng: pin.lng });
        if (pin.count > 1) stacked += pin.count - 1;
      } else if (Math.abs(pin.lat - view.lat) <= view.span / 2 && Math.abs(pin.lng - view.lng) <= view.span / 2) {
        const span = view.span / 4;
        const cell = `${span}:${Math.round(pin.lat / (span / 2))}:${Math.round(pin.lng / (span / 2))}`;
        if (!queued.has(cell)) {
          queued.add(cell);
          queue.push({ lat: pin.lat, lng: pin.lng, span });
        }
      }
    }
    if (views % 25 === 0) log(`${views} map view(s), ${pubs.size} pub(s) of ${total} listed, ${queue.length} cluster(s) left`);
  }
  return { paths: [...pubs.keys()].sort(), views, total, stacked };
}

const PAGE_FACTS = () => {
  const graph = [...document.querySelectorAll('script[type="application/ld+json"]')].flatMap((node) => {
    try {
      return JSON.parse(node.textContent)["@graph"] ?? [];
    } catch {
      return [];
    }
  });
  const bar = graph.find((item) => item?.["@type"] === "Bar") ?? null;
  const heading = [...document.querySelectorAll("main h2")].find((node) => /^prices$/i.test(node.textContent.trim()));
  const section = heading?.parentElement?.parentElement ?? null;
  const rows = [];
  if (section) {
    for (const priceNode of section.querySelectorAll("p, span")) {
      const price = priceNode.textContent.trim();
      if (!/^£\d/.test(price) || priceNode.children.length > 0) continue;
      let row = priceNode.parentElement;
      while (row && row.parentElement !== section) row = row.parentElement;
      if (!row) continue;
      const spans = [...row.querySelectorAll("span")].map((node) => node.textContent.replace(/\s+/g, " ").trim());
      rows.push({
        label: spans.find((text) => /\p{L}/u.test(text) && !/^£/.test(text) && !/ ago$/.test(text)) ?? "",
        price,
        age: spans.find((text) => / ago$/.test(text)) ?? null,
        happyHour: /happy hour/i.test(row.textContent),
      });
    }
  }
  return {
    name: typeof bar?.name === "string" ? bar.name : "",
    address: typeof bar?.address?.streetAddress === "string" ? bar.address.streetAddress : "",
    lat: Number.isFinite(bar?.geo?.latitude) ? bar.geo.latitude : null,
    lng: Number.isFinite(bar?.geo?.longitude) ? bar.geo.longitude : null,
    rows,
  };
};

const pageFile = (pathname) => path.join(PAGES_DIR, `${encodeURIComponent(pathname.slice("/pub/".length))}.json`);

async function readPubPage(page, pathname) {
  const url = openDataSourceUrl(CHEAPEST_PINT_SOURCE_ID, pathname);
  const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
  const status = response?.status() ?? 0;
  if (status === 403 || status === 429) throw new StopRun(`HTTP ${status} on ${url.pathname}: stopping`);
  if (new URL(page.url()).host !== url.host) throw new StopRun(`${url.pathname} landed on ${page.url()}: stopping`);
  try {
    await page.waitForFunction(
      () => [...document.querySelectorAll('script[type="application/ld+json"]')].some((node) => node.textContent.includes('"Bar"')),
      null,
      { timeout: 20_000 },
    );
  } catch {
    return null;
  }
  return { path: pathname, readAt: new Date().toISOString(), ...(await page.evaluate(PAGE_FACTS)) };
}

async function collect(log) {
  const { chromium } = await import("playwright");
  const gapMs = (harvestSource(CHEAPEST_PINT_SOURCE_ID)?.crawlDelaySeconds ?? 2) * 1000;
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        await routeCheapestPintNavigation(route);
      } else {
        await route.continue();
      }
    });
    mkdirSync(PAGES_DIR, { recursive: true });
    let listing = existsSync(PUBS_FILE) ? read(PUBS_FILE) : null;
    if (!listing || process.argv.includes("--relist")) {
      listing = await listPubs(page, gapMs, log);
      if (listing.paths.length === 0) throw new StopRun("The map listed no pub: stopping");
      writeFileSync(PUBS_FILE, `${JSON.stringify(listing)}\n`);
      log(`map: ${listing.paths.length} pub page(s) from ${listing.views} view(s); the map counted ${listing.total}`);
    }
    let pagesRead = 0;
    let unreadable = 0;
    for (const pathname of listing.paths) {
      if (existsSync(pageFile(pathname))) continue;
      await sleep(gapMs);
      const facts = await readPubPage(page, pathname);
      if (!facts) {
        unreadable += 1;
        continue;
      }
      writeFileSync(pageFile(pathname), `${JSON.stringify(facts)}\n`);
      pagesRead += 1;
      if (pagesRead % 50 === 0) log(`${pagesRead} pub page(s) read`);
    }
    return { listed: listing.paths.length, read: pagesRead, unreadable };
  } finally {
    await browser.close();
  }
}

// --- building the committed file ---------------------------------------------

/** The price pack the cached pages support. */
export function buildCheapestPintPack(cached, grid, origin) {
  const rows = [];
  const unmatched = { "no-identity": 0, "no-venue": 0, ambiguous: 0 };
  const counts = { pagesRead: 0, pricedPages: 0, matchedPubs: 0, rows: 0, undatedRows: 0 };
  let readAt = "";
  for (const facts of cached) {
    if (typeof facts?.path !== "string" || cheapestPintPubPath(facts.path.slice("/pub/".length)) !== facts.path) continue;
    if (typeof facts.readAt !== "string" || !Array.isArray(facts.rows)) continue;
    if (EXCLUDED_PAGES.has(facts.path)) continue;
    counts.pagesRead += 1;
    if (facts.readAt > readAt) readAt = facts.readAt;
    const observations = readCheapestPintPub(facts.rows, facts.readAt);
    counts.undatedRows += facts.rows.filter((row) => !row?.age).length;
    if (observations.length === 0) continue;
    counts.pricedPages += 1;
    const match = matchGuinndexPub({ name: facts.name, lat: facts.lat, lng: facts.lng, formatted_address: facts.address }, grid);
    if (!match.ok) {
      unmatched[match.reason] += 1;
      continue;
    }
    counts.matchedPubs += 1;
    const sourceUrl = new URL(facts.path, origin).href;
    for (const observation of observations) {
      rows.push({ venueId: match.venueId, venueName: match.venueName, sourceUrl, ...observation });
    }
  }
  rows.sort((a, b) => a.venueId.localeCompare(b.venueId) || a.drinkLabel.localeCompare(b.drinkLabel) || a.sourceUrl.localeCompare(b.sourceUrl));
  counts.rows = rows.length;
  return {
    source: CHEAPEST_PINT_PUBLISHER,
    sourceId: CHEAPEST_PINT_SOURCE_ID,
    readAt,
    counts: { ...counts, unmatched },
    rows,
  };
}

async function main() {
  const log = (line) => console.log(`[cheapestpint] ${line}`);
  if (process.argv.includes("--collect")) {
    try {
      log(JSON.stringify(await collect(log)));
    } catch (error) {
      if (error instanceof StopRun) {
        console.error(`[cheapestpint] ${error.message}. The price pack was not written. Earlier cache entries remain.`);
        process.exit(1);
      }
      throw error;
    }
  }
  if (!existsSync(PAGES_DIR)) throw new Error(`No cache at ${path.relative(ROOT, PAGES_DIR)}: run with --collect first`);
  const cached = readdirSync(PAGES_DIR)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => read(path.join(PAGES_DIR, file)));
  const slim = existsSync(LONDON_SLIM) ? read(LONDON_SLIM) : { rows: [] };
  const baseRows = baseRowsFromShards();
  const grid = indexCandidates(venueCandidates({ baseRows, slimRows: Array.isArray(slim.rows) ? slim.rows : [] }));
  const pack = buildCheapestPintPack(cached, grid, openDataSourceUrl(CHEAPEST_PINT_SOURCE_ID, "/").origin);
  if (pack.rows.length === 0) throw new Error("The cache supports no matched, dated price: the price pack was left unchanged");
  writeFileSync(OUT_FILE, `${JSON.stringify(pack, null, 2)}\n`);
  log(JSON.stringify(pack.counts));
  log(`${pack.rows.length} row(s) written to ${path.relative(ROOT, OUT_FILE)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
