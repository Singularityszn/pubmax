#!/usr/bin/env node
/**
 * Mitchells & Butlers (Nicholson's) drink price harvester using local refresh providers.
 *
 * Merges into public/data/drink_price_updates/latest.json (preserves Greene King rows).
 *
 * Usage:
 *   node scripts/firecrawl_mbplc_prices.mjs [--limit N] [--brand nicholsons]
 */

import {
  mkdirSync,
  readFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { readMenuPrices, writeMenuPrices } from "./lib/menuPriceFile.mjs";
import { fileURLToPath } from "node:url";
import {
  buildVenueIndexes,
  mergeDrinkUpdates,
  resolveVenueKeyFromHints,
  resolveVenueKeyFromPubName,
  slugFromMbplcDrinksUrl,
} from "./lib/venueMatch.mjs";
import { assertProviderCredentials, discoverRefreshPages } from "./lib/localRefreshProviders.mjs";
import {
  HarvestMenuTransportError,
  assertTransportCredentials,
  createMenuPageHarvester,
  parseMenuTransportArg,
} from "./lib/harvestMenuTransport.mjs";
import {
  readValidatedMenuPageCache,
  writeMenuPageCache,
} from "./lib/harvestMenuCache.mjs";
import { mapMbplcSectionToCategory } from "./lib/menuSectionCategory.mjs";
import { menuOwnerVerdict, menuPageKey, readMenuPageOwners } from "./lib/menuPageOwners.mjs";
import { isHarvestableChainMenuUrl } from "../lib/harvest/sourcePolicy.ts";
import { createRobotsChecker } from "../lib/harvest/robots.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const OUT_DIR = join(ROOT, "public", "data", "drink_price_updates");
const MENU_CACHE = join(ROOT, ".firecrawl", "menus", "nicholsons");
const DEFAULT_URLS = join(ROOT, "data", "nicholsons_london_drink_urls.txt");
const DATASET_PATH = join(ROOT, "public", "data", "pint_prices_app_dataset.json");
const SOURCE_ID = "mitchells-butlers-menu-prices";

const SOURCE = {
  label: "Nicholson's — official drinks menu",
  licence:
    "All rights reserved — first-party publisher of its own pub menus/prices; read-only, attributed use only.",
};

const SOURCE_REFUSAL_CODES = new Set([
  "policy-refused",
  "robots-refused",
  "redirect-refused",
  "missing-final-url",
  "invalid-final-url",
]);

function isSourceRefusal(error) {
  return error instanceof HarvestMenuTransportError && SOURCE_REFUSAL_CODES.has(error.code);
}

function sameMenuUrl(left, right) {
  try {
    const normalise = (value) => {
      const url = new URL(value);
      url.search = "";
      url.hash = "";
      return url.href.replace(/\/$/, "");
    };
    return normalise(left) === normalise(right);
  } catch {
    return false;
  }
}

const DRINK_CATEGORIES = new Set([
  "beer",
  "wine",
  "whisky",
  "gin",
  "vodka",
  "rum",
  "cocktail",
  "shot",
  "alcohol-free",
  "soft-drink",
  "coffee",
  "other",
]);

// --- parser ------------------------------------------------------------------

const TOP_SECTION = /^##\s+(.+)$/;
const SUB_SECTION = /^###\s+(.+)$/;
const ITEM_HEADING = /^####\s+(.+)$/;
const POUND_PRICE = /£\s*(\d+(?:\.\d{2})?)/;
const BARE_PRICE = /^\s*(\d+\.\d{2})\s*$/;

function priceFromLines(lines) {
  for (const line of lines) {
    const trimmed = line.trim().toLowerCase();
    if (
      trimmed === "glass" ||
      trimmed === "bottle" ||
      trimmed === "pint" ||
      trimmed.endsWith(" kcal") ||
      trimmed.endsWith("% vol.") ||
      trimmed.includes(" vol.")
    ) {
      continue;
    }
    const pound = line.match(POUND_PRICE);
    if (pound) return parseFloat(pound[1]);
    const bare = line.match(BARE_PRICE);
    if (bare) {
      const value = parseFloat(bare[1]);
      if (value >= 1.5 && value <= 80) return value;
    }
  }
  return null;
}

function parseMbplcMenuMarkdown(markdown) {
  const lines = markdown.split(/\r?\n/);
  const out = [];
  let topSection = null;
  let subSection = null;
  let itemName = null;
  let itemLines = [];

  const activeSection = () => subSection ?? topSection;

  const resolveCategory = () => {
    const fromTop = topSection ? mapMbplcSectionToCategory(topSection) : null;
    const fromSub = subSection ? mapMbplcSectionToCategory(subSection) : null;
    if (fromSub && fromSub !== "other") return fromSub;
    return fromTop;
  };

  const flushItem = () => {
    if (!itemName) {
      itemLines = [];
      return;
    }
    const section = activeSection();
    if (!section) {
      itemName = null;
      itemLines = [];
      return;
    }
    const category = resolveCategory();
    if (!category) {
      itemName = null;
      itemLines = [];
      return;
    }
    const price = priceFromLines(itemLines);
    if (price !== null) {
      out.push({ drinkName: itemName.trim(), category, priceGbp: price });
    }
    itemName = null;
    itemLines = [];
  };

  for (const line of lines) {
    const topMatch = line.match(TOP_SECTION);
    if (topMatch) {
      flushItem();
      topSection = topMatch[1].trim();
      subSection = null;
      continue;
    }
    const subMatch = line.match(SUB_SECTION);
    if (subMatch) {
      flushItem();
      subSection = subMatch[1].trim();
      continue;
    }
    const itemMatch = line.match(ITEM_HEADING);
    if (itemMatch) {
      flushItem();
      itemName = itemMatch[1].trim();
      itemLines = [];
      continue;
    }
    if (itemName) itemLines.push(line);
  }
  flushItem();
  return out;
}

function pubNameFromMbplcMarkdown(markdown) {
  const match = markdown.match(/^##\s+(.+)$/m);
  return match?.[1]?.trim() ?? null;
}

/** Nicholson's slug tokens for fuzzy match (theoldthamesideinnlondonbridge). */
function hintsFromNicholsonsSlug(slug) {
  const stripped = slug
    .replace(/^the/, "")
    .replace(/london$/, "")
    .replace(/(southbank|londonbridge|soholondon|mayfairlondon|coventgardenlondon)/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();
  const chunks = stripped.match(/[a-z]{4,}/g) ?? [];
  return [...new Set(chunks)].slice(0, 6);
}

// A name or a slug is not a location. main() keeps a key only when a pub that
// states the page as its own website stands beside that venue.
function resolveNicholsonsVenueKey(url, markdown, indexes) {
  const pubName = pubNameFromMbplcMarkdown(markdown);
  const byName = resolveVenueKeyFromPubName(pubName, indexes);
  if (byName) return byName;

  const slug = slugFromMbplcDrinksUrl(url);
  if (!slug) return null;
  const hints = hintsFromNicholsonsSlug(slug);
  return resolveVenueKeyFromHints(hints, indexes);
}

// Keep this cache path stable. Downstream merge scripts treat it as an input contract.

async function assertMenuReadAllowed(url, robotsChecker) {
  if (!isHarvestableChainMenuUrl(url, SOURCE_ID)) {
    throw new HarvestMenuTransportError("policy-refused", `sourcePolicy refused ${url}`);
  }
  const robots = await robotsChecker(url);
  if (!robots.allowed) {
    throw new HarvestMenuTransportError(
      "robots-refused",
      `robots.txt refused ${url}: ${robots.evidence}`,
    );
  }
}

function isNicholsonsOwnedUpdate(update) {
  if (update?.source?.label === SOURCE.label) return true;
  try {
    const hostname = new URL(update?.source?.url).hostname.toLowerCase();
    return hostname === "nicholsonspubs.co.uk" || hostname.endsWith(".nicholsonspubs.co.uk");
  } catch {
    return false;
  }
}

async function retainPermittedExistingUpdates(existing, robotsChecker, owners) {
  const decisions = new Map();
  const retained = [];
  for (const update of existing) {
    if (!isNicholsonsOwnedUpdate(update)) {
      retained.push(update);
      continue;
    }
    const url = update?.source?.url;
    if (menuOwnerVerdict(url, update.venueKey, owners).verdict !== "same-pub") continue;
    if (!decisions.has(url)) {
      decisions.set(
        url,
        assertMenuReadAllowed(url, robotsChecker).then(
          () => true,
          (error) => {
            if (isSourceRefusal(error)) return false;
            throw error;
          },
        ),
      );
    }
    if (await decisions.get(url)) retained.push(update);
  }
  return retained;
}

async function scrapeMenu(url, outPath, harvester, robotsChecker) {
  await assertMenuReadAllowed(url, robotsChecker);
  const cached = await readValidatedMenuPageCache({
    requestedUrl: url,
    markdownPath: outPath,
    validateResolvedMenuUrl: harvester.validateResolvedMenuUrl,
  });
  if (cached) return cached;
  mkdirSync(dirname(outPath), { recursive: true });
  const page = await harvester.fetchMenuPage(url);
  return writeMenuPageCache({ requestedUrl: url, markdownPath: outPath, page });
}

function parseArgs(argv) {
  let limit = 43;
  let urlsFile = DEFAULT_URLS;
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === "--limit" && argv[i + 1]) {
      limit = parseInt(argv[++i], 10);
    } else if (argv[i] === "--urls-file" && argv[i + 1]) {
      urlsFile = argv[++i];
    }
  }
  return { limit, urlsFile };
}

async function main() {
  const { limit, urlsFile } = parseArgs(process.argv);
  const transport = parseMenuTransportArg();
  const previous = readMenuPrices(OUT_DIR);
  assertTransportCredentials(transport);
  const robotsChecker = createRobotsChecker();
  const harvester = createMenuPageHarvester({
    transport,
    sourceId: SOURCE_ID,
    robotsChecker,
  });

  const knownUrls = readFileSync(urlsFile, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("http"));
  let discoveredUrls = [];
  if (process.env.EXA_API_KEY?.trim()) {
    assertProviderCredentials(["pub-discovery"]);
    const discoveries = await discoverRefreshPages({
      query: "new London Nicholson's pub official drinks menu prices",
      includeDomains: ["nicholsonspubs.co.uk"],
      numResults: Math.min(10, Math.max(1, limit)),
    });
    discoveredUrls = discoveries
    .map((result) => result.url)
    .filter((url) => {
      try {
        const parsed = new URL(url);
        return parsed.hostname.endsWith("nicholsonspubs.co.uk") && /\/drinks\/?$/i.test(parsed.pathname);
      } catch {
        return false;
      }
    });
  }
  const candidates = limit > 1 && discoveredUrls.length
    ? [discoveredUrls[0], ...knownUrls]
    : knownUrls;
  const urls = [...new Set(candidates)].slice(0, limit);

  const dataset = JSON.parse(readFileSync(DATASET_PATH, "utf8"));
  const indexes = buildVenueIndexes(dataset);
  const owners = readMenuPageOwners(ROOT);
  const existing = await retainPermittedExistingUpdates(previous.updates, robotsChecker, owners);

  const updates = [];
  const refusedVenueKeys = new Set();
  const refusedRequestedUrls = new Set();
  let scraped = 0;
  let matched = 0;
  let unmatched = 0;
  let wrongPub = 0;
  let noOwner = 0;
  let noVenue = 0;
  let refused = 0;
  const reportWrongPub = (pageUrl, venueKey, owner) => {
    const venue = `${venueKey.slice(0, 45)}…`;
    if (owner.verdict === "other-pub") {
      wrongPub += 1;
      console.warn(
        `WRONG_PUB ${pageUrl} belongs to ${owner.owner.name}, ${owner.metres} m from ${venue}`,
      );
    } else {
      noOwner += 1;
      console.warn(
        `NO_OWNER ${pageUrl}: no pub states this page as its website, so ${venue} is a match by name alone`,
      );
    }
  };
  const venueKeys = [...indexes.rowsByKey.keys()];
  for (const url of urls) {
    const slug = slugFromMbplcDrinksUrl(url) ?? "unknown";
    const cachePath = join(MENU_CACHE, `${slug}.md`);
    const targetVenueKey = resolveNicholsonsVenueKey(url, "", indexes);
    // A page whose owner has no venue beside it can price none, so it is not fetched.
    if (
      owners.has(menuPageKey(url)) &&
      !venueKeys.some((key) => menuOwnerVerdict(url, key, owners).verdict === "same-pub")
    ) {
      noVenue += 1;
      console.warn(`NO_VENUE ${url}: no venue stands beside the pub that owns this page`);
      continue;
    }
    // Asked twice: of the page requested, before any fetch, and of the page a
    // live or cached fetch landed on, because a redirect can carry the request
    // to another pub's menu on the same host.
    const requestedOwner = targetVenueKey
      ? menuOwnerVerdict(url, targetVenueKey, owners)
      : { verdict: "owner-unknown" };
    if (requestedOwner.verdict === "other-pub") {
      reportWrongPub(url, targetVenueKey, requestedOwner);
      continue;
    }
    let page;
    try {
      page = await scrapeMenu(url, cachePath, harvester, robotsChecker);
    } catch (error) {
      if (isSourceRefusal(error)) {
        if (targetVenueKey) refusedVenueKeys.add(targetVenueKey);
        refusedRequestedUrls.add(url);
        refused += 1;
        console.warn(`REFUSED ${url}: ${error.message}`);
        continue;
      }
      throw error;
    }
    scraped += 1;
    const { markdown, finalUrl } = page;

    const venueKey = resolveNicholsonsVenueKey(url, markdown, indexes);
    if (!venueKey) {
      unmatched += 1;
      const pubName = pubNameFromMbplcMarkdown(markdown);
      console.warn(`UNMATCHED ${pubName ?? slug} for ${url}`);
      continue;
    }
    const landedOwner = menuOwnerVerdict(finalUrl, venueKey, owners);
    if (landedOwner.verdict !== "same-pub") {
      reportWrongPub(finalUrl, venueKey, landedOwner);
      // The requested page now leads elsewhere, so no row can cite it for this pub.
      if (!sameMenuUrl(finalUrl, url)) refusedRequestedUrls.add(url);
      continue;
    }
    matched += 1;

    const drinks = parseMbplcMenuMarkdown(markdown);
    for (const d of drinks) {
      if (!DRINK_CATEGORIES.has(d.category)) continue;
      updates.push({
        venueKey,
        drinkName: d.drinkName,
        category: d.category,
        priceGbp: d.priceGbp,
        source: {
          ...SOURCE,
          url: finalUrl,
        },
        observedAt: page.observedAt,
      });
    }
    const pubName = pubNameFromMbplcMarkdown(markdown) ?? slug;
    console.log(`  ${pubName}: ${drinks.length} drinks → ${venueKey.slice(0, 45)}…`);
  }

  const retainedExisting = existing.filter(
    (row) =>
      !(
        isNicholsonsOwnedUpdate(row) &&
        (refusedVenueKeys.has(row.venueKey) ||
          [...refusedRequestedUrls].some((url) => sameMenuUrl(row?.source?.url, url)))
      ),
  );
  const merged = mergeDrinkUpdates(retainedExisting, updates);
  writeMenuPrices(OUT_DIR, previous, merged);

  console.log(
    `\nDone: transport=${transport} scraped=${scraped} matched=${matched} unmatched=${unmatched} wrongPub=${wrongPub} noOwner=${noOwner} noVenue=${noVenue} refused=${refused} newRows=${updates.length} totalRows=${merged.length}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
