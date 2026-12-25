#!/usr/bin/env node
// The Context.dev half of the UK price crawl, as a resumable batch over the
// remaining pages.
//
//   npm run harvest:uk-prices-contextdev -- --dry-run
//   npm run harvest:uk-prices-contextdev -- --kind chain-menu --limit 400
//   npm run harvest:uk-prices-contextdev -- --kind pub-site --limit 200 --hosts 80
//
// WHY THIS EXISTS. The remaining UK and Ireland pubs need a queue: a pub's
// stated website home page and the drinks links it states, or a permitted
// chain's per-pub menu page. Every page goes through the SAME
// lib/harvest/ukPriceCrawl.ts rules the document and rendered lanes use, and
// each answer is recorded so a rerun never spends a credit on a page already
// read.
//
// WHAT IT REFUSES TO READ AGAIN.
//
//   * a venue that already has a listed price in the published bundle;
//   * a URL the earlier crawl lanes already read;
//   * a pub-site host the earlier lanes already read, or a venue in
//     data/uk_prices/no_price_sites.jsonl;
//   * a site the snapshot shares between two pubs, because attribution is
//     ambiguous (the rule singlePubSiteTargets already owns);
//   * a page recorded in this lane's ledger, unless its failure was transient.
//
// PERMISSION. lib/harvest/sourcePolicy.ts and lib/harvest/robots.ts stay the
// gate on every URL. Context.dev is a FETCH LAYER, NEVER A PERMISSION, so a
// refused host costs no credit. A redirect is asked about again.
//
// SPEND. One markdown scrape is one credit. Requests are spaced to the
// account's observed one-per-second rate, and one createContextDevBudget caps
// the whole run, retries included. The run never spends past the reserve.

import nextEnv from "@next/env";
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { contextDevUsage, createContextDevBudget, isContextDevConfigured, scrapeMarkdown } from "../../../lib/contextDev.ts";
import { createRobotsChecker } from "../../../lib/harvest/robots.ts";
import {
  harvestSourcesOfKind,
  isHarvestSourceAllowed,
  isHarvestableOperatorUrl,
} from "../../../lib/harvest/sourcePolicy.ts";
import {
  categoryFor,
  cheapestPerCategory,
  hasFoodWords,
  pageMayPriceThisPub,
  pageNamesAnotherBranch,
  pageStatesADrinksList,
  readVenueDrinkPrices,
  renderLooksEmpty,
  siteHarvestPriceKey,
} from "../../../lib/harvest/ukPriceCrawl.ts";
import { expandUkPriceBundleRows } from "../../../lib/ukPriceBundleStorage.ts";
import { PUB_SITE_MENU_PAGES, renderedMenuLinks, singlePubSiteTargets } from "./pubSites.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
nextEnv.loadEnvConfig(ROOT);

const COUNTRY = option("--country", "uk");
if (!["uk", "ie"].includes(COUNTRY)) {
  console.error("--country must be uk or ie");
  process.exit(2);
}
const IS_IE = COUNTRY === "ie";
const VENUE_PREFIX = IS_IE ? "venue-ie-" : "venue-uk-";
const CURRENCY = IS_IE ? "EUR" : "GBP";
const OSM_PACKS = IS_IE
  ? [path.join(ROOT, "data/osm/ie/ie_osm_pubs.json"), path.join(ROOT, "data/osm/ie/ie_osm_bars.json")]
  : [path.join(ROOT, "data/osm/uk/uk_osm_pubs.json")];
const BASE_MANIFEST = path.join(ROOT, "public/data/uk_base/manifest.json");
const BUNDLE_ROWS = path.join(ROOT, "public/data/uk_prices/rows.json");
const PRIOR_SCRAPES = IS_IE ? [] : ["site_harvest.jsonl", "london_scrape.jsonl", "towns_scrape.jsonl"].map((file) =>
  path.join(ROOT, "data/uk_prices", file),
);
const NO_PRICE_SITES = IS_IE ? null : path.join(ROOT, "data/uk_prices/no_price_sites.jsonl");
const RENDERED_LEDGER = path.join(ROOT, IS_IE ? "data-harvest/contextdev-price-ie/rendered.json" : "data-harvest/uk_prices/rendered.json");
const OUT_DIR = path.join(ROOT, IS_IE ? "data-harvest/contextdev-price-ie" : "data-harvest/contextdev-price");
const STAGED_ROWS = path.join(OUT_DIR, "rows.jsonl");
const LEDGER_PATH = path.join(OUT_DIR, "ledger.json");
const REPORT_PATH = path.join(OUT_DIR, "report.json");

// The lane's freshness contract: a menu read may be a week old before it is
// refetched, and never older.
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;
const DEFAULT_REQUEST_LIMIT = 25;
const DEFAULT_RESERVE_CREDITS = 500;
const RETRYABLE_PAGE_REASONS = new Set(["RATE_LIMITED", "NETWORK", "TIMEOUT", "PROVIDER_UNAVAILABLE"]);
const MAX_ATTEMPTS = 3;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const flag = (name) => process.argv.includes(name);
function option(name, fallback) {
  const at = process.argv.indexOf(name);
  if (at === -1) return fallback;
  const value = process.argv[at + 1];
  return value && !value.startsWith("--") ? value : fallback;
}

const DRY_RUN = flag("--dry-run");
const LIMIT = Math.max(1, Number(option("--limit", String(DEFAULT_REQUEST_LIMIT))));
const HOST_LIMIT = option("--hosts", null) === null ? Number.POSITIVE_INFINITY : Math.max(1, Number(option("--hosts")));
const RESERVE = Math.max(0, Number(option("--reserve", String(DEFAULT_RESERVE_CREDITS))));
const CONCURRENCY = Math.max(1, Number(option("--concurrency", "4")));
const MIN_REQUEST_GAP_MS = Math.max(0, Number(option("--min-gap-ms", "1100")));
const ONLY = option("--only", null);
const ONLY_HOSTS = ONLY ? ONLY.split(",").map((name) => name.trim().toLowerCase()).filter(Boolean) : null;
const KIND = option("--kind", "all");
if (!["all", "pub-site", "chain-menu"].includes(KIND)) {
  console.error("--kind must be all, pub-site or chain-menu");
  process.exit(2);
}

// One Context.dev request per slot, so a concurrent worker never trips the
// account's observed one-per-second rate limit and wastes a retry.
let nextRequestAt = 0;
async function pacedFetch(input, init) {
  const now = Date.now();
  const wait = Math.max(0, nextRequestAt - now);
  nextRequestAt = Math.max(now, nextRequestAt) + MIN_REQUEST_GAP_MS;
  if (wait > 0) await sleep(wait);
  return fetch(input, init);
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function baseVenueId(osmId) {
  if (typeof osmId !== "string") return null;
  const match = /^(node|way|relation)\/(\d+)$/.exec(osmId.trim());
  return match ? `${VENUE_PREFIX}${match[1][0]}${match[2]}` : null;
}

function snapshotPubs() {
  const pubs = [];
  for (const file of OSM_PACKS) {
    const snapshot = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(snapshot)) pubs.push(...snapshot);
    else pubs.push(...(snapshot.pubs ?? snapshot.bars ?? []));
  }
  return pubs;
}

export function compactContextDevMarkdown(markdown) {
  return String(markdown ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\n[ \t]*\n(?:[ \t]*\n)*/g, "\n");
}

const META_LABEL = /^(?:contains|suitable for|vegetarian|vegan|allergen|allergens|dietary|gluten|adults need|v\/ve|vg|v)\b/i;
const BOILER_LABEL = /^(?:size\s*:|price\s*:|extra shot\b|large bottle\b|small bottle\b|bottle\b|btl\.?$|glass\b$)/i;
const COCKTAIL_MARKERS = /\b(coolers?|sours?|spritz|mule|martini|fizz|punch|smash|collins|highball|mojito|daiquiri|margarita|negroni|old fashioned)\b/i;
const BRAND_CATEGORY = [
  ["whisky", /\b(whisk(?:y|ey)|scotch|bourbon|single malt|single pot still|bushmills|jameson|tullamore|tyrconnell|connemara|dunville|fercullen|irishman|kilbeggan|knappogue|lambay|paddy|powers|redbreast|teeling|green spot|yellow spot|red spot|midleton|jura|whistlers?|bodega cask|bourbon cask|sherry cask|wine cask|madeira cask|port cask|sauternes)\b/i],
  ["gin", /\b(gin|gordon'?s|bombay|tanqueray|hendrick'?s|beefeater|drumshanbo|gunpowder)\b/i],
  ["vodka", /\b(vodka|smirnoff|absolut|grey goose|istil)\b/i],
  ["rum", /\b(rum|bacardi|captain morgan|kraken|havana club|sailor jerry)\b/i],
  ["shot", /\b(shot|shots|tequila|sambuca|j[aä]germeister|jagerbomb|tequila rose)\b/i],
];
const SPIRIT_CATEGORIES = new Set(["whisky", "gin", "vodka", "rum", "shot"]);

function cleanLabel(label) {
  if (typeof label !== "string") return "";
  return label.replace(/\\/g, " ").replace(/\s+/g, " ")
    .replace(/^[\s|_*–—-]+/, "").replace(/[\s|_*]+$/, "").trim();
}

function brandCategory(label) {
  for (const [category, pattern] of BRAND_CATEGORY) if (pattern.test(label)) return category;
  return null;
}

/** Drop boilerplate, food and ambiguous labels, and repair a category the page made obvious. */
export function cleanContextDevRow(row) {
  const label = cleanLabel(row.drinkLabel);
  if (!/[A-Za-z]/.test(label) || label.length < 2) return null;
  if (META_LABEL.test(label) || BOILER_LABEL.test(label)) return null;
  if (/[£€]\s?\d/.test(label)) return null;
  if (hasFoodWords(label)) return null;
  if (/west coast cooler/i.test(label) || (/\b(fernet|limoncello)\b/i.test(label) && row.category === "wine" && !/spritz/i.test(label))) return null;
  if (/\([^)]*\/[^)]*\)/.test(label)) return null;
  if (/\b(?:gin|vodka|whiskey|whisky|rum)\s+or\s+(?:gin|vodka|whiskey|whisky|rum)\b/i.test(label)) return null;
  let category = row.category;
  if (category === "cocktail" || category === "alcohol-free") return { ...row, category, drinkLabel: label };
  if (COCKTAIL_MARKERS.test(label)) return { ...row, category: "cocktail", drinkLabel: label };
  const detected = brandCategory(label) ?? categoryFor(label, Math.floor(label.length / 2));
  if (detected && detected !== category) {
    if (category === "coffee" && detected === "shot" && /\b(?:coffee|espresso)\b/i.test(label)) return { ...row, category, drinkLabel: label };
    const spiritToSpirit = SPIRIT_CATEGORIES.has(detected) && (SPIRIT_CATEGORIES.has(category) || category === "beer" || category === "wine");
    const coffeeLabel = detected === "coffee" && category === "whisky" && /irish coffee/i.test(label);
    if (!spiritToSpirit && !coffeeLabel) return null;
    category = detected;
  }
  return { ...row, category, drinkLabel: label };
}

function jsonLines(file) {
  if (!existsSync(file)) return [];
  const rows = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      // A malformed line is validate-data's finding, not this lane's.
    }
  }
  return rows;
}

function curatedOwnerMap() {
  const owners = new Map();
  if (IS_IE || !existsSync(BASE_MANIFEST)) return owners;
  const manifest = JSON.parse(readFileSync(BASE_MANIFEST, "utf8"));
  for (const shard of manifest.shards ?? []) {
    const file = path.join(ROOT, "public", manifest.urlPrefix, `${shard.id}.json`);
    if (!existsSync(file)) continue;
    for (const pub of JSON.parse(readFileSync(file, "utf8")).pubs ?? []) {
      if (pub[5]) owners.set(pub[0], pub[5]);
    }
  }
  return owners;
}

function listedVenueIds() {
  if (IS_IE || !existsSync(BUNDLE_ROWS)) return new Set();
  const rows = expandUkPriceBundleRows(JSON.parse(readFileSync(BUNDLE_ROWS, "utf8")));
  return new Set(rows.filter((row) => row.standing !== "estimate" && typeof row.venueId === "string").map((row) => row.venueId));
}

function alreadyScraped() {
  const urls = new Set();
  const hosts = new Set();
  if (IS_IE) return { urls, hosts };
  for (const file of PRIOR_SCRAPES) {
    for (const row of jsonLines(file)) {
      if (typeof row.sourceUrl === "string") urls.add(row.sourceUrl);
      const host = typeof row.host === "string" ? row.host : hostOf(row.sourceUrl);
      if (host) hosts.add(host);
    }
  }
  for (const row of jsonLines(NO_PRICE_SITES)) {
    if (typeof row.sourceUrl === "string") urls.add(row.sourceUrl);
    const host = hostOf(row.sourceUrl);
    if (host) hosts.add(host);
  }
  return { urls, hosts };
}

function readLedger() {
  if (!existsSync(LEDGER_PATH)) return { version: 1, targets: {} };
  try {
    const parsed = JSON.parse(readFileSync(LEDGER_PATH, "utf8"));
    return { version: 1, targets: parsed.targets ?? {} };
  } catch {
    return { version: 1, targets: {} };
  }
}

function existingRenderedPages() {
  if (!existsSync(RENDERED_LEDGER)) return new Set();
  try {
    return new Set(Object.keys(JSON.parse(readFileSync(RENDERED_LEDGER, "utf8")).pages ?? {}));
  } catch {
    return new Set();
  }
}

function needsRetry(entry) {
  if (!entry) return false;
  if ((entry.attempts ?? 1) >= MAX_ATTEMPTS) return false;
  return entry.outcome === "fetch-failed" &&
    (entry.pages ?? []).some((page) => RETRYABLE_PAGE_REASONS.has(page.reason));
}

function chainMenuTargets(pubs, context) {
  const allowed = harvestSourcesOfKind("chain-menu-prices").filter(isHarvestSourceAllowed);
  const allowedHosts = new Map();
  for (const source of allowed) {
    const host = hostOf(source.url);
    if (host) allowedHosts.set(host, source);
    for (const extra of source.renderedMenuHosts ?? []) allowedHosts.set(extra, source);
  }
  const targets = [];
  const seen = new Set();
  for (const pub of pubs) {
    const website = typeof pub.website === "string" ? pub.website.trim() : "";
    if (!website) continue;
    const host = hostOf(website);
    if (!host) continue;
    if (ONLY_HOSTS && !ONLY_HOSTS.some((name) => host === name || host.endsWith(`.${name}`))) continue;
    const source = [...allowedHosts.entries()].find(([known]) => host === known || host.endsWith(`.${known}`))?.[1];
    if (!source) continue;
    const venueId = baseVenueId(pub.osmId);
    if (!venueId) continue;
    const owner = context.owners.get(venueId.replace(VENUE_PREFIX, "")) ?? venueId;
    if (context.priced.has(venueId) || context.priced.has(owner)) continue;
    if (context.noPriceVenues.has(venueId) || context.noPriceVenues.has(owner)) continue;
    let menuUrl;
    try {
      const base = new URL(website.includes("//") ? website : `https://${website}`);
      base.pathname = `${base.pathname.replace(/\/$/, "")}${source.menuPathSuffix ?? "/menu"}`;
      base.search = "";
      base.hash = "";
      menuUrl = base.toString();
    } catch {
      continue;
    }
    if (context.noPriceUrls.has(menuUrl) || context.scraped.urls.has(menuUrl)) continue;
    if (context.renderedPages.has(menuUrl) || seen.has(menuUrl)) continue;
    const entry = context.ledger.targets[menuUrl];
    if (entry && !needsRetry(entry)) continue;
    seen.add(menuUrl);
    targets.push({
      kind: "chain-menu",
      sourceId: source.id,
      venueId,
      osmId: pub.osmId ?? null,
      name: pub.name ?? null,
      postcode: pub.postcode ?? null,
      lat: pub.lat ?? null,
      lng: pub.lng ?? null,
      locality: pub.locality ?? null,
      address: pub.address ?? null,
      host,
      homeUrl: menuUrl,
    });
  }
  return targets.sort((a, b) => a.host.localeCompare(b.host) || a.homeUrl.localeCompare(b.homeUrl));
}

function candidateTargets(ledger) {
  const pubs = snapshotPubs();
  const menuUrlByOsm = new Map(pubs.filter((pub) => typeof pub.menuUrl === "string" && pub.menuUrl).map((pub) => [pub.osmId, pub.menuUrl]));
  const owners = curatedOwnerMap();
  const priced = listedVenueIds();
  const scraped = alreadyScraped();
  const renderedPages = existingRenderedPages();
  const noPrice = NO_PRICE_SITES ? jsonLines(NO_PRICE_SITES) : [];
  const noPriceVenues = new Set(noPrice.map((row) => row.venueId).filter(Boolean));
  const noPriceUrls = new Set(noPrice.map((row) => row.sourceUrl).filter(Boolean));
  const noPriceHosts = new Set(noPrice.map((row) => hostOf(row.sourceUrl)).filter(Boolean));

  let chains = [];
  if (!IS_IE && KIND !== "pub-site") {
    chains = chainMenuTargets(pubs, { owners, priced, scraped, renderedPages, noPriceVenues, noPriceUrls, ledger });
  }
  let sites = [];
  if (KIND !== "chain-menu") {
    sites = singlePubSiteTargets(pubs, { only: ONLY_HOSTS, idPrefix: VENUE_PREFIX }).filter((target) => {
      const owner = owners.get(target.venueId.replace(VENUE_PREFIX, "")) ?? target.venueId;
      if (priced.has(target.venueId) || priced.has(owner)) return false;
      if (noPriceVenues.has(target.venueId) || noPriceVenues.has(owner)) return false;
      if (noPriceUrls.has(target.homeUrl) || noPriceHosts.has(target.host)) return false;
      if (scraped.hosts.has(target.host) || scraped.urls.has(target.homeUrl)) return false;
      const entry = ledger.targets[target.homeUrl];
      if (entry && !needsRetry(entry)) return false;
      if (renderedPages.has(target.homeUrl)) return false;
      return true;
    }).map((target) => ({
      ...target,
      kind: "pub-site",
      ...(menuUrlByOsm.get(target.osmId) ? { menuUrl: menuUrlByOsm.get(target.osmId) } : {}),
    }))
      .sort((a, b) => a.host.localeCompare(b.host) || a.homeUrl.localeCompare(b.homeUrl));
  }
  return { chains, sites, all: [...chains, ...sites] };
}

function saveCapture(url, markdown) {
  mkdirSync(path.join(OUT_DIR, "pages"), { recursive: true });
  const name = `${createHash("sha256").update(url).digest("hex").slice(0, 24)}.md`;
  const file = path.join(OUT_DIR, "pages", name);
  writeFileSync(file, markdown);
  return path.relative(ROOT, file);
}

function markdownLinks(markdown) {
  const links = [];
  for (const match of markdown.matchAll(/(?<!!)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const href = match[2]?.trim();
    if (href) links.push(href);
  }
  return links;
}

function mapScrapeError(error) {
  const refusal =
    error.code === "SOURCE_REFUSED" ||
    error.code === "ROBOTS_REFUSED" ||
    error.code === "ROBOTS_UNCHECKED";
  return { outcome: refusal ? "refused" : "fetch-failed", reason: error.code, evidence: error.message };
}

async function readPage(url, { robots, budget, target, identity, readAt }) {
  const result = await scrapeMarkdown(url, {
    robots,
    budget,
    maxAgeMs: MAX_AGE_MS,
    fetchImpl: pacedFetch,
  });
  if (result.status === "not-configured") return { outcome: "context-dev-not-configured" };
  if (result.status === "error") return { url, ...mapScrapeError(result.error) };

  const landedUrl = result.url || url;
  // A redirect was never covered by the permission asked for the requested URL.
  if (hostOf(landedUrl) !== hostOf(url)) return { url, outcome: "redirected-off-site", landedUrl };
  if (!isHarvestableOperatorUrl(landedUrl)) return { url, outcome: "refused", reason: "SOURCE_REFUSED", landedUrl };
  if (pageNamesAnotherBranch(landedUrl, identity)) return { url, outcome: "other-branch", landedUrl };
  if (landedUrl !== url) {
    const decision = await robots(landedUrl);
    if (!decision.allowed) return { url, outcome: decision.reason, landedUrl, evidence: decision.evidence };
  }
  if (!pageMayPriceThisPub(landedUrl, target, 1)) return { url, outcome: "other-branch", landedUrl };
  const markdown = compactContextDevMarkdown(result.markdown);
  if (renderLooksEmpty(markdown)) return { url, outcome: "render-empty", landedUrl };

  const priceMarkdown = CURRENCY === "EUR" ? markdown.replace(/€/g, "£") : markdown;
  const reading = readVenueDrinkPrices(priceMarkdown);
  const cleaned = reading.kept.map(cleanContextDevRow).filter(Boolean);
  const filtered = { kept: cleaned, drops: reading.drops };
  const rows = pageStatesADrinksList(filtered) ? cheapestPerCategory(filtered) : [];
  if (rows.length > 0) {
    return {
      url: landedUrl,
      markdown,
      observedAt: readAt,
      outcome: "priced",
      linesOnPage: reading.kept.length,
      capturePath: saveCapture(landedUrl, markdown),
      rows,
    };
  }
  return { url: landedUrl, markdown, observedAt: readAt, outcome: "menu-states-no-price" };
}

function identityOf(target) {
  return {
    name: target.name,
    locality: target.locality,
    address: target.address,
    website: target.homeUrl,
  };
}

function pageRecord(url, page) {
  return {
    url,
    outcome: page.outcome,
    ...(page.reason ? { reason: page.reason } : {}),
    ...(page.capturePath ? { capture: page.capturePath } : {}),
  };
}

async function readChainMenu(target, { robots, budget }) {
  const page = await readPage(target.homeUrl, {
    robots,
    budget,
    target,
    identity: identityOf(target),
    readAt: new Date().toISOString(),
  });
  const pages = [pageRecord(target.homeUrl, page)];
  if (page.outcome === "priced") {
    return {
      outcome: "priced",
      pages,
      rows: page.rows.map((row) => ({
        ...row,
        sourceUrl: page.url,
        observedAt: page.observedAt,
        linesOnPage: page.linesOnPage,
      })),
    };
  }
  return { outcome: page.outcome, pages, rows: [] };
}

async function readPubSite(target, { robots, budget }) {
  const identity = identityOf(target);
  const pages = [];
  const byKey = new Map();
  const addRows = (rows, page) => {
    for (const row of rows) {
      const key = siteHarvestPriceKey(row.category, row.drinkLabel, row.servingSize);
      const held = byKey.get(key);
      if (!held || row.priceGbp < held.priceGbp) {
        byKey.set(key, {
          ...row,
          sourceUrl: page.url,
          observedAt: page.observedAt,
          linesOnPage: page.linesOnPage,
        });
      }
    }
  };

  const home = await readPage(target.homeUrl, {
    robots,
    budget,
    target,
    identity,
    readAt: new Date().toISOString(),
  });
  pages.push(pageRecord(target.homeUrl, home));
  if (home.outcome === "priced") addRows(home.rows, home);

  let linkFailure = home.outcome === "refused" || home.outcome.startsWith("robots") ? home.outcome : null;
  if (home.markdown) {
    const links = renderedMenuLinks(markdownLinks(home.markdown), target.homeUrl, PUB_SITE_MENU_PAGES);
    if (target.menuUrl && target.menuUrl !== target.homeUrl && !links.includes(target.menuUrl)
      && hostOf(target.menuUrl) === hostOf(target.homeUrl)
      && isHarvestableOperatorUrl(target.menuUrl)
      && !pageNamesAnotherBranch(target.menuUrl, identity)) {
      links.push(target.menuUrl);
    }
    for (const link of links) {
      if (pageNamesAnotherBranch(link, identity)) continue;
      if (budget.remaining() <= 0) break;
      const page = await readPage(link, {
        robots,
        budget,
        target,
        identity,
        readAt: new Date().toISOString(),
      });
      pages.push(pageRecord(link, page));
      if (page.outcome === "priced") addRows(page.rows, page);
      else if (page.outcome !== "menu-states-no-price") linkFailure ??= page.outcome;
      if (page.outcome === "context-dev-not-configured") break;
    }
  }

  const rows = [...byKey.values()];
  if (rows.length > 0) return { outcome: "priced", pages, rows };
  const succeeded = pages.filter((page) => page.outcome === "menu-states-no-price" || page.outcome === "priced").length;
  const homeOutcome = home.outcome;
  const outcome = linkFailure
    ?? (homeOutcome !== "menu-states-no-price" && homeOutcome !== "priced" ? homeOutcome
      : succeeded > 1 ? "menu-states-no-price" : "no-menu-page-found");
  return { outcome, pages, rows: [] };
}

function appendRows(target, rows) {
  if (rows.length === 0 || DRY_RUN) return;
  const lines = rows.map((row) =>
    JSON.stringify({
      host: target.host,
      venueId: target.venueId,
      osmId: target.osmId,
      name: target.name,
      postcode: target.postcode,
      lat: target.lat,
      lng: target.lng,
      category: row.category,
      ...(IS_IE
        ? { country: "IE", currency: "EUR", priceEur: row.priceGbp }
        : { priceGbp: row.priceGbp }),
      ...(row.drinkLabel ? { drinkLabel: row.drinkLabel } : {}),
      ...(row.servingSize ? { servingSize: row.servingSize } : {}),
      sourceUrl: row.sourceUrl,
      observedAt: row.observedAt,
      pubsOnHost: 1,
      linesOnPage: row.linesOnPage ?? 0,
      renderer: "context.dev",
    }),
  );
  // Staged for review before the published site-harvest ledger is touched.
  mkdirSync(OUT_DIR, { recursive: true });
  appendFileSync(STAGED_ROWS, `${lines.join("\n")}\n`);
}

async function main() {
  if (!DRY_RUN && !isContextDevConfigured()) {
    console.error("CONTEXT_DEV_API_KEY is not configured; nothing was sent.");
    process.exitCode = 2;
    return;
  }
  const ledger = readLedger();
  const candidates = candidateTargets(ledger);
  const targets = candidates.all;
  const due = Number.isFinite(HOST_LIMIT) ? targets.slice(0, HOST_LIMIT) : targets;
  console.log(
    `[contextdev-price] ${candidates.chains.length} chain menu page(s) and ${candidates.sites.length} single-pub site(s) due, ${due.length} selected`,
  );

  if (DRY_RUN) {
    for (const target of due.slice(0, 20)) console.log(`  ${target.kind}  ${target.host}  ${target.name}  ${target.homeUrl}`);
    console.log(`[contextdev-price] dry run: nothing fetched, 0 credits spent`);
    return;
  }

  const balance = await contextDevUsage({ maxAttempts: 1 });
  if (balance.status !== "ok") {
    console.error(`[contextdev-price] cannot read credit balance: ${balance.status === "error" ? balance.error.code : balance.status}`);
    process.exitCode = 1;
    return;
  }
  const creditsRemaining = balance.creditsRemaining;
  const spendable = Math.max(0, creditsRemaining - RESERVE);
  const requestLimit = Math.min(LIMIT, spendable);
  if (requestLimit <= 0) {
    console.log(`[contextdev-price] balance ${creditsRemaining}, reserve ${RESERVE}; nothing to spend`);
    return;
  }
  const budget = createContextDevBudget(requestLimit);
  const robots = createRobotsChecker();
  const outcomes = {};
  const started = Date.now();
  let done = 0;
  let rowsWritten = 0;
  let stoppedForBudget = false;
  let stop = false;

  console.log(`[contextdev-price] balance ${creditsRemaining}, reserve ${RESERVE}, run limit ${requestLimit} request(s), concurrency ${CONCURRENCY}, gap ${MIN_REQUEST_GAP_MS}ms`);
  let next = 0;
  async function worker() {
    for (;;) {
      if (stop) return;
      if (budget.remaining() <= 0) {
        stoppedForBudget = true;
        return;
      }
      const target = due[next++];
      if (!target) return;
      const result = target.kind === "chain-menu"
        ? await readChainMenu(target, { robots, budget })
        : await readPubSite(target, { robots, budget });
      const exhaustedEarly = result.rows.length === 0 && result.pages.some((page) => page.reason === "BUDGET_EXHAUSTED");
      if (exhaustedEarly) {
        stoppedForBudget = true;
        return;
      }
      const previous = ledger.targets[target.homeUrl];
      const attempts = (previous?.attempts ?? 0) + 1;
      ledger.targets[target.homeUrl] = {
        kind: target.kind,
        venueId: target.venueId,
        name: target.name,
        host: target.host,
        outcome: result.outcome,
        checkedAt: new Date().toISOString(),
        attempts,
        pages: result.pages,
        rowCount: result.rows.length,
      };
      appendRows(target, result.rows);
      rowsWritten += result.rows.length;
      outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
      done += 1;
      mkdirSync(OUT_DIR, { recursive: true });
      writeFileSync(LEDGER_PATH, `${JSON.stringify(ledger, null, 2)}\n`);
      console.log(`  ${result.outcome.padEnd(24)} ${target.kind === "chain-menu" ? "[chain] " : ""}${target.name} (${target.host}) ${result.rows.length} row(s)`);
      if (result.outcome === "context-dev-not-configured") stop = true;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const after = await contextDevUsage({ maxAttempts: 1 });
  const creditsAfter = after.status === "ok" ? after.creditsRemaining : null;
  const report = {
    version: 1,
    generatedAt: new Date().toISOString(),
    reader: "context.dev",
    country: COUNTRY,
    currency: CURRENCY,
    kind: KIND,
    candidatesRemaining: targets.length - done,
    targetsInLedger: Object.keys(ledger.targets).length,
    targetsReadThisRun: done,
    requestsAttempted: budget.spent(),
    rowsWrittenThisRun: rowsWritten,
    outcomes,
    creditsBefore: creditsRemaining,
    creditsAfter,
    creditsSpent: creditsAfter === null ? null : creditsRemaining - creditsAfter,
    stoppedForBudget,
    elapsedSeconds: Math.round((Date.now() - started) / 1000),
  };
  mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[contextdev-price] ${done} target(s), ${budget.spent()} request attempt(s), ${report.creditsSpent} credit(s), ${rowsWritten} row(s)`);
  console.log(`[contextdev-price] report → ${path.relative(ROOT, REPORT_PATH)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
