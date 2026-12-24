/**
 * Merge London chain scrapes (Young's, Nicholson's, Eating Europe) into
 * venue_menu_enrichment.json + a match report.
 *
 * Governance:
 * - Young's + Nicholson's = first-party OK for menus/prices.
 * - Eating Europe = editorial ONLY (heritage/crawl) — NEVER prices.
 * - Prefer honest enrichment links over invented £ prices.
 * - Do not copy secrets (FIRECRAWL_API_KEY etc.) into data/.
 *
 * Usage: node scripts/merge_london_chain_scrapes.mjs
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  matchNicholsonVenue,
  nicholsonIdentityFromSlug,
  nicholsonSlugFromUrl,
} from "../lib/nicholsons.ts";
import { matchYoungsVenue, parseYoungsGardenMarkdown, youngsHostname } from "../lib/youngs.ts";
import { stableVenueIdFromKey, venueGroupingKey } from "./lib/venueCanonicalization.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const FIRECRAWL_DIR = join(ROOT, ".firecrawl");
const CHAINS_DIR = join(ROOT, "data", "london_chains");
const ENRICHMENT_PATH = join(ROOT, "public", "data", "venue_menu_enrichment.json");
const DATASET_PATH = join(ROOT, "public", "data", "pint_prices_app_dataset.json");
const MATCH_REPORT_PATH = join(CHAINS_DIR, "match_report.json");

// --- I/O helpers ---

function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function ensureDir(path) {
  mkdirSync(path, { recursive: true });
}

function archiveMarkdown(patterns, destDir) {
  ensureDir(destDir);
  if (!existsSync(FIRECRAWL_DIR)) return [];
  const files = readdirSync(FIRECRAWL_DIR).filter((f) => f.endsWith(".md"));
  const copied = [];
  for (const file of files) {
    if (!patterns.some((re) => re.test(file))) continue;
    copyFileSync(join(FIRECRAWL_DIR, file), join(destDir, file));
    copied.push(file);
  }
  return copied;
}

function hasReliablePoundPrices(markdown) {
  const pounds = markdown.match(/£\s?\d+(?:\.\d{1,2})?/g) ?? [];
  return pounds.length >= 3;
}

function gardenPubsByHost(gardenRaw) {
  const gardenByHost = new Map();
  for (const row of gardenRaw) {
    if (!row?.url) continue;
    const host = youngsHostname(row.url);
    if (!host) continue;
    const existing = gardenByHost.get(host) ?? {
      url: row.url.split("/garden")[0].replace(/\/+$/, "") || row.url,
      region: row.region,
      sourcePage: row.sourcePage,
      name: "",
    };
    if (
      row.name &&
      !/^explore/i.test(row.name) &&
      row.name.length < 80 &&
      !/best pub gardens|for those looking|burger shack/i.test(row.name)
    ) {
      existing.name = row.name;
    }
    if (row.region) existing.region = row.region;
    gardenByHost.set(host, existing);
  }
  return gardenByHost;
}

function matchEditorialVenue(pub, dataset) {
  const pc = pub.postcode.toLowerCase().replace(/\s+/g, "");
  let hit = null;
  for (const venue of dataset) {
    const addr = (venue.address ?? "").toLowerCase().replace(/\s+/g, "");
    if (pc && addr.includes(pc)) {
      hit = venue;
      break;
    }
  }
  if (!hit && pub.name === "The Grenadier") {
    hit =
      dataset.find((v) => /grenadier/i.test(v.name) && /wilton|sw1x/i.test(v.address)) ?? null;
  }
  if (!hit) {
    for (const venue of dataset) {
      const nameL = venue.name.toLowerCase();
      if (!pub.aliases.some((a) => nameL.includes(a))) continue;
      if (!/\blondon\b|\bec\d|\bw\d|\bsw\d|\bse\d|\bn\d|\be\d|\bnw\d/i.test(venue.address)) {
        continue;
      }
      // Ambiguous common names require postcode (already tried).
      if (["the albion", "ship soho", "ye olde mitre", "ye old mitre", "olde mitre"].some((a) =>
        pub.aliases.includes(a),
      )) {
        continue;
      }
      hit = venue;
      break;
    }
  }
  return hit;
}

function preferredEnrichment(prev, rec) {
  if (prev && prev.source === "greene-king.co.uk") {
    // Keep Greene King as the primary overlay; do not graft another chain's tiles.
    return prev;
  } else if (prev && prev.source === "nicholsonspubs.co.uk" && rec.source === "youngs.co.uk") {
    return prev;
  } else {
    return { ...prev, ...rec };
  }
}

function main() {
  const archived = {
    youngs: archiveMarkdown([/^youngs\.co\.uk-/], join(CHAINS_DIR, "youngs", "raw")),
    nicholsons: archiveMarkdown(
      [/^nicholsonspubs\.co\.uk/],
      join(CHAINS_DIR, "nicholsons", "raw"),
    ),
    eatingeurope: archiveMarkdown(
      [/^eatingeurope\.com-/],
      join(CHAINS_DIR, "eatingeurope", "raw"),
    ),
  };

  const rows = loadJson(DATASET_PATH);
  const byKey = new Map();
  for (const row of rows) {
    const venueKey = venueGroupingKey(row);
    if (byKey.has(venueKey)) continue;
    byKey.set(venueKey, {
      venueKey,
      venueId: stableVenueIdFromKey(venueKey),
      name: row.pub_name,
      address: row.address ?? "",
      website: row.website ?? "",
    });
  }
  const dataset = [...byKey.values()];

  const nichUrls = loadJson(join(CHAINS_DIR, "nicholsons", "london_pub_urls.json"));
  const nichMatched = [];
  const nichUnmatched = [];
  const enrichmentAdditions = {};

  for (const url of nichUrls) {
    const slug = nicholsonSlugFromUrl(url) ?? url.split("/").filter(Boolean).pop();
    if (!slug) continue;
    const identity = nicholsonIdentityFromSlug(slug);
    const match = matchNicholsonVenue(identity, dataset);
    const foodmenuFile = join(
      FIRECRAWL_DIR,
      `nicholsonspubs.co.uk-restaurants-london-${slug}-foodmenu.md`,
    );
    let pricesReliable = false;
    if (existsSync(foodmenuFile)) {
      pricesReliable = hasReliablePoundPrices(readFileSync(foodmenuFile, "utf8"));
    }
    const entry = {
      slug: identity.slug,
      name: identity.name,
      baseUrl: identity.baseUrl,
      match: match
        ? {
            venueId: match.venueId,
            venueKey: match.venueKey,
            matchedName: match.matchedName,
            method: match.method,
            score: match.score,
          }
        : null,
      pricesReliable,
      drinkPricesEmitted: false,
    };
    if (match) {
      nichMatched.push(entry);
      enrichmentAdditions[match.venueId] = {
        source: "nicholsonspubs.co.uk",
        menuUrl: identity.foodmenuUrl,
        bookingUrl: identity.bookingsUrl,
        categoryTiles: [
          {
            id: "food-1",
            label: "Food",
            hint: "Opens the Nicholson's food menu",
            href: identity.foodmenuUrl,
          },
          {
            id: "drinks-1",
            label: "Drinks",
            hint: "Opens the Nicholson's drinks menu",
            href: identity.drinksUrl,
          },
        ],
      };
    } else {
      nichUnmatched.push(entry);
    }
  }

  const gardenRaw = loadJson(join(CHAINS_DIR, "youngs", "garden_pubs_raw.json"));
  const gardenByHost = gardenPubsByHost(gardenRaw);

  const youngsMdFiles = [
    ...archived.youngs.map((f) => join(CHAINS_DIR, "youngs", "raw", f)),
    ...readdirSync(FIRECRAWL_DIR)
      .filter((f) => f.startsWith("youngs.co.uk-best-pub-gardens"))
      .map((f) => join(FIRECRAWL_DIR, f)),
  ];
  for (const file of [...new Set(youngsMdFiles)]) {
    if (!existsSync(file)) continue;
    const pubs = parseYoungsGardenMarkdown(
      readFileSync(file, "utf8"),
      file.split(/[\\/]/).pop(),
    );
    for (const pub of pubs) {
      const host = youngsHostname(pub.url);
      if (!host) continue;
      const existing = gardenByHost.get(host) ?? {
        url: pub.url,
        region: undefined,
        sourcePage: pub.sourcePage,
        name: pub.name,
      };
      if (pub.name) existing.name = pub.name;
      if (pub.sourcePage) existing.sourcePage = pub.sourcePage;
      gardenByHost.set(host, existing);
    }
  }

  const youngsMatched = [];
  const youngsUnmatched = [];
  const beerGardenHints = [];

  for (const [host, pub] of gardenByHost) {
    const identity = {
      name: pub.name || host,
      url: pub.url.startsWith("http") ? pub.url : `https://${host}`,
      region: pub.region,
      sourcePage: pub.sourcePage,
    };
    const match = matchYoungsVenue(identity, dataset);
    const entry = {
      host,
      name: identity.name,
      url: identity.url,
      region: pub.region ?? null,
      match: match
        ? {
            venueId: match.venueId,
            venueKey: match.venueKey,
            matchedName: match.matchedName,
            method: match.method,
            score: match.score,
          }
        : null,
    };
    if (match) {
      youngsMatched.push(entry);
      beerGardenHints.push({
        venueId: match.venueId,
        venueKey: match.venueKey,
        hint: "beerGarden",
        source: "youngs.co.uk",
        note: "Listed on Young's official best pub gardens guides; apply on slim rebuild or via curated UI.",
      });
      if (!enrichmentAdditions[match.venueId]) {
        enrichmentAdditions[match.venueId] = {
          source: "youngs.co.uk",
          menuUrl: identity.url,
          categoryTiles: [
            {
              id: "garden-1",
              label: "Pub site",
              hint: "Young's beer garden pub — opens the official pub website",
              href: identity.url,
            },
          ],
        };
      }
    } else {
      youngsUnmatched.push(entry);
    }
  }

  const eeMd = join(FIRECRAWL_DIR, "eatingeurope.com-blog-londons-pubs.md");
  const eePubs = [
    { name: "The Mayflower", aliases: ["mayflower"], postcode: "SE16 4NF" },
    { name: "Lord Wargrave", aliases: ["wargrave"], postcode: "W1H 5HE" },
    {
      name: "Ye Old Mitre",
      aliases: ["ye olde mitre", "ye old mitre", "olde mitre"],
      postcode: "EC1N 6SJ",
    },
    { name: "The Albion", aliases: ["the albion"], postcode: "N1 1HW" },
    { name: "The Spaniards Inn", aliases: ["spaniards"], postcode: "NW3 7JJ" },
    { name: "The Ship Soho", aliases: ["ship soho"], postcode: "W1F 0TT" },
    { name: "The Grenadier", aliases: ["grenadier"], postcode: "SW1X 7NR" },
  ];
  const eeMatched = [];
  const eeUnmatched = [];
  for (const pub of eePubs) {
    const hit = matchEditorialVenue(pub, dataset);
    if (hit) {
      eeMatched.push({
        name: pub.name,
        venueId: hit.venueId,
        venueKey: hit.venueKey,
        matchedName: hit.name,
      });
    } else {
      eeUnmatched.push({ name: pub.name, postcode: pub.postcode });
    }
  }

  const existing = existsSync(ENRICHMENT_PATH)
    ? loadJson(ENRICHMENT_PATH)
    : { version: 1, venues: {} };
  if (!existing.venues || typeof existing.venues !== "object") existing.venues = {};
  existing.version = 1;

  for (const [venueId, rec] of Object.entries(enrichmentAdditions)) {
    const prev = existing.venues[venueId];
    existing.venues[venueId] = preferredEnrichment(prev, rec);
  }
  writeFileSync(ENRICHMENT_PATH, `${JSON.stringify(existing, null, 2)}\n`);

  const report = {
    generatedAt: new Date().toISOString(),
    archived,
    nicholsons: {
      total: nichUrls.length,
      matched: nichMatched.length,
      unmatched: nichUnmatched.length,
      matchedVenues: nichMatched,
      unmatchedPubs: nichUnmatched,
      note: "Foodmenu scrapes are image hubs without extractable £ prices — enrichment links only; no drink_price_updates invented.",
    },
    youngs: {
      total: gardenByHost.size,
      matched: youngsMatched.length,
      unmatched: youngsUnmatched.length,
      matchedVenues: youngsMatched,
      unmatchedPubs: youngsUnmatched,
      beerGardenHints,
      note: "beerGardenHints are documented for slim rebuild / curated UI; not forced into venues_slim here.",
    },
    eatingeurope: {
      sourceUrl: "https://www.eatingeurope.com/blog/londons-pubs/",
      governance: "editorial-only — never prices",
      markdownPresent: existsSync(eeMd),
      matched: eeMatched.length,
      unmatched: eeUnmatched.length,
      matchedVenues: eeMatched,
      unmatchedPubs: eeUnmatched,
    },
    enrichment: {
      path: "public/data/venue_menu_enrichment.json",
      totalVenues: Object.keys(existing.venues).length,
      addedOrUpdated: Object.keys(enrichmentAdditions).length,
    },
  };
  ensureDir(CHAINS_DIR);
  writeFileSync(MATCH_REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);

  console.log(
    JSON.stringify(
      {
        nicholsons: { matched: nichMatched.length, unmatched: nichUnmatched.length },
        youngs: { matched: youngsMatched.length, unmatched: youngsUnmatched.length },
        eatingeurope: { matched: eeMatched.length, unmatched: eeUnmatched.length },
        enrichmentVenues: Object.keys(existing.venues).length,
        archivedCounts: {
          youngs: archived.youngs.length,
          nicholsons: archived.nicholsons.length,
          eatingeurope: archived.eatingeurope.length,
        },
      },
      null,
      2,
    ),
  );
}

main();
