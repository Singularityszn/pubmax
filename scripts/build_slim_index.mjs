// Build the SLIM venue index the map needs to render pins + labels + price
// colour + neighbourhood, WITHOUT shipping the ~6 MB raw price dataset to every visitor.
//
// The map only needs, per venue: a stable id (to deep-link + fetch heavy detail
// on open), name, lat/lng, the cheapest numeric price (for the label + colour),
// and a borough plus any existing locality. This script groups the raw rows the SAME way
// lib/venues.ts#groupVenuePrices does — same FNV-1a stable id, same grouping
// key — so every slim id is byte-identical to the "venue-…" id the rest of the
// app links by. The heavy detail (all prices, amenities, curation) is fetched
// lazily per-id via /api/venue/[id].
//
// Run once at build/refresh:  node scripts/build_slim_index.mjs
//
// The grouping/id logic below is a plain-JS MIRROR of lib/venues.ts (importing
// TS from a .mjs is awkward); __tests__/venuesSlim.test.ts asserts a sample of
// the ids this produces equals stableVenueIdFromKey(venueGroupingKey(...)) from
// the real TS, so the mirror can never silently drift.

import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { buildClock } from "./lib/buildClock.mjs";
import { typeRelativePriceBands } from "./lib/typeRelativePriceBands.mjs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tsImport } from "tsx/esm/api";
import { compactFairPintPayload } from "../lib/slimListingPrices.mjs";
import { cleanVenueName, reviewedVenueAddress } from "../lib/curatedVenueName.mjs";
import { verifiedVenuePoint } from "../lib/verifiedVenuePoint.mjs";

import {
  CORE_FILE,
  buildShardPayload,
  hashedShardPayload,
  MANIFEST_FILE,
  SPATIAL_GRID,
  buildSpatialShardManifest,
  classifySpatialShards,
  spatialCellIndex,
  spatialCellId,
  spatialShardFile,
} from "./lib/slimShards.mjs";
import { loadStationZones, nearestStationZone } from "./lib/stationZones.mjs";
import { canonicalFamousRows, isCurrentFamousVenue } from "./lib/currentFamousVenue.mjs";
import { nightOutPlaceRowValidationErrors } from "../lib/nightOutPlaceContract.mjs";
import { buildSlimPriceEvidence } from "./lib/slimPriceEvidence.mjs";
import { isCurrentVenueRow, isLivePintBundleRow, isLivePriceRow } from "../lib/priceRowEligibility.mjs";
import { legacyOsmVenueKind } from "../lib/legacyOsmVenueKind.mjs";
import { buildVenueFeatureHints } from "./lib/venueFeatureHints.mjs";
import { readPlacesEnrichmentPacks } from "./lib/placesEnrichmentStamp.mjs";
import { UK_OSM_PUBS_FILE } from "../lib/ukOsmPubsFile.mjs";
import { isManagedChainPub } from "./lib/chainPubClassifier.mjs";

const { parseUkPriceBundleRows } = await tsImport("../lib/ukPriceBundle.ts", import.meta.url);
const { expandUkPriceBundleRows } = await tsImport("../lib/ukPriceBundleStorage.ts", import.meta.url);
const { LONDON_NEARBY_PRICES_FILE, londonNearbyPriceRows } = await tsImport("../lib/nearbyPricePack.ts", import.meta.url);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const RAW_PATH = path.join(
  ROOT,
  "public",
  "data",
  "pint_prices_app_dataset.json",
);
const SLIM_PATH = path.join(ROOT, "public", "data", "venues_slim.json");
const DATA_DIR = path.join(ROOT, "public", "data");
const FAMOUS_VENUE_PATHS = [
  path.join(ROOT, "data", "famous_venues", "bars.json"),
  path.join(ROOT, "data", "famous_venues", "late_food.json"),
  path.join(ROOT, "data", "famous_venues", "restaurants.json"),
];
const FAMOUS_VENUE_REMOVED_PATH = path.join(
  ROOT,
  "data",
  "famous_venues",
  "removed.json",
);

// A region is loaded from the manifest plus the viewport and one grid ring.
// Keep individual cells small enough that a phone never pays for London-wide
// presence pins before it has looked there.
const SHARD_BUDGET_BYTES = 150 * 1024;
// All-in budget across every shard (core + outer). A regression that bloats the
// whole index — not just first paint — still fails CI.
const TOTAL_BUDGET_BYTES = 1200 * 1024;
const GENERATED_DIR = path.join(ROOT, "data", "generated");
const DETAIL_INDEX_PATH = path.join(GENERATED_DIR, "venue_detail_index.json");
const DETAIL_ROWS_PATH = path.join(GENERATED_DIR, "venue_details.jsonl");

// Greater London bounding box — a safety net mirroring
// scripts/export_app_dataset_json.py and scripts/validate-data.mjs. The export
// already drops out-of-bounds rows; this guards the slim index against any that
// slip through a hand-edited JSON.
const LAT_MIN = 51.26;
const LAT_MAX = 51.72;
const LON_MIN = -0.55;
const LON_MAX = 0.3;

function inLondon(lat, lng) {
  return lat >= LAT_MIN && lat <= LAT_MAX && lng >= LON_MIN && lng <= LON_MAX;
}

function softDrinkHints(subtypes) {
  return subtypes?.size ? { drinkSubtypes: Array.from(subtypes).sort() } : {};
}

function famousVenueFilterHints(row, drinkSubtypes) {
  return {
    searchText: `${row.name} ${row.address} ${row.borough}`.toLowerCase(),
    amenities: {
      food: row.kind === "food" || row.kind === "restaurant",
      cocktails: row.kind === "bar" && row.anchor.kind === "house_cocktail",
      beerGarden: false,
      liveSports: false,
      nonAlcoholic: false,
    },
    ...softDrinkHints(drinkSubtypes),
    curation: { nearWater: false, hasStory: true },
    canonical: true,
    ...(row.kind === "bar"
      ? {
          drinkCategories: [
            row.anchor.kind === "pint"
              ? "beer"
              : row.anchor.kind === "wine"
                ? "wine"
                : "cocktail",
          ],
        }
      : {}),
    ...(row.kind === "food" || row.kind === "restaurant"
      ? { cuisineTags: ["kitchen"] }
      : {}),
  };
}

// A malformed seed row fails the build. A well-formed row whose verification
// window has lapsed, or that has no price anchor (isCurrentFamousVenue), is not
// current. famousRowsForRebuild refuses to write when that would drop a venue
// the last slim index shipped.
function assertCurrentFamousVenueRows(rows, now) {
  const malformed = rows.filter(
    (row) => nightOutPlaceRowValidationErrors(row).length > 0,
  );
  if (malformed.length > 0) {
    throw new Error(
      `Famous venue seed contract failed: ${malformed
        .map((row) => row.id)
        .join(", ")}`,
    );
  }
  const current = [];
  const withheld = [];
  for (const row of rows) {
    if (isCurrentFamousVenue(row, now)) current.push(row);
    else withheld.push(row);
  }
  if (withheld.length > 0) {
    console.log(
      `withholding ${withheld.length} famous venue(s) with lapsed or missing verification or no anchor: ${withheld.map((row) => row.id).join(", ")}`,
    );
  }
  return current;
}

const FAMOUS_SLIM_KINDS = new Set(["bar", "food", "restaurant"]);

/** Famous venue ids in a slim payload, the set a later rebuild must not shrink. */
function shippedFamousVenueIds(payload) {
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  return rows
    .filter((row) => row && FAMOUS_SLIM_KINDS.has(row.kind) && (row.anchorLabel || !row.id?.startsWith("venue-")))
    .map((row) => row.id);
}

/**
 * Rows the rebuild may write. A build-time rebuild (refreshAt null) keeps the
 * clock the last slim was stamped with, so the calendar alone never changes it;
 * only an explicit refresh moves the clock. A non-empty seed that is entirely
 * lapsed, or any shipped id missing from the current set and not named in
 * data/famous_venues/removed.json, fails before a shorter index is written.
 * A shipped seed row whose anchor was removed is withheld, not a failure.
 */
function famousRowsForRebuild(seedRows, { lastSlim, removedIds, refreshAt, aliases = {} }) {
  let at = refreshAt;
  if (!at) {
    const stampedAt = Date.parse(lastSlim?.generatedAt);
    if (!Number.isFinite(stampedAt)) {
      throw new Error(
        "build:slim rebuilds at the committed venues_slim.json generatedAt and found none; run npm run refresh:slim",
      );
    }
    at = new Date(stampedAt);
  }
  const builtAt = famousVenueClock(seedRows, at);
  if (!refreshAt) {
    const unstamped = seedRows.filter(
      (row) => Date.parse(row.observedAt) > builtAt.getTime(),
    );
    if (unstamped.length > 0) {
      throw new Error(
        `famous seed row(s) observed after the committed stamp ${at.toISOString()}: ${unstamped.map((row) => row.id).join(", ")}; the seed was re-verified or added after the committed stamp; run npm run refresh:slim, then commit the slim`,
      );
    }
  }
  const kept = assertCurrentFamousVenueRows(seedRows, builtAt);
  const keptIds = new Set(kept.map((row) => aliases[row.id] ?? row.id));
  const seedById = new Map(seedRows.map((row) => [row.id, row]));
  const allowedRemovals = new Set(removedIds);
  const lapsed = [];
  const removed = [];
  for (const id of shippedFamousVenueIds(lastSlim)) {
    if (keptIds.has(aliases[id] ?? id)) continue;
    const seedRow = seedById.get(id);
    // A curator who removes a row's anchor withholds it on purpose.
    if (seedRow) {
      if (seedRow.anchor) lapsed.push(id);
    } else if (!allowedRemovals.has(id)) removed.push(id);
  }
  if (lapsed.length > 0 || removed.length > 0) {
    const parts = [];
    if (lapsed.length > 0) {
      parts.push(
        `not current at ${builtAt.toISOString()} for ${lapsed.length}: ${lapsed.join(", ")}`,
      );
    }
    if (removed.length > 0) {
      parts.push(
        `no longer in the seed and not in data/famous_venues/removed.json: ${removed.join(", ")}`,
      );
    }
    throw new Error(
      `slim rebuild would drop famous venue(s); ${parts.join("; ")}`,
    );
  }
  if (seedRows.length > 0 && kept.length === 0) {
    throw new Error(
      `slim rebuild would keep 0 famous venues from a seed of ${seedRows.length}`,
    );
  }
  return { builtAt, rows: kept };
}

// A valid row's window is at most NIGHT_OUT_PLACE_MAX_AGE_MS, so which rows are
// current only changes at some row's observedAt or expiresAt. The latest of those
// at or before now keeps exactly the rows now would, and a rebuild between two of
// them writes the same bytes.
function famousVenueClock(rows, now) {
  const boundaries = rows
    .flatMap((row) => [Date.parse(row.observedAt), Date.parse(row.expiresAt)])
    .filter((ms) => Number.isFinite(ms) && ms <= now.getTime());
  return new Date(Math.max(0, ...boundaries));
}

// --- mirror of lib/venues.ts grouping + id logic (keep in lockstep) ----------

function normaliseVenueKeyPart(value) {
  return String(value).trim().toLowerCase().replace(/\s+/g, " ");
}

function venueGroupingKey(row) {
  return [
    normaliseVenueKeyPart(row.pub_name),
    normaliseVenueKeyPart(row.address),
    Number(row.latitude).toFixed(5),
    Number(row.longitude).toFixed(5),
  ].join("|");
}

function stableVenueIdFromKey(key) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `venue-${(hash >>> 0).toString(36)}`;
}

// --- filter hint helpers ------------------------------------------------------

function truthyFlag(value) {
  return ["yes", "true", "y", "1"].includes(
    String(value ?? "")
      .trim()
      .toLowerCase(),
  );
}

const NA_BRANDS = [
  "lucky saint",
  "nanny state",
  "big drop",
  "mash gang",
  "days brewing",
  "beck's blue",
  "becks blue",
  "free damm",
  "erdinger alkoholfrei",
  "infinite session",
  "impossibrew",
  "st peter's without",
];

const NA_PATTERNS = [
  /alcohol[\s-]?free/i,
  /non[\s-]?alcoholic/i,
  /\balcohol[\s-]?free\b/i,
  /\b0[.,]0\b/,
  /\b0[.,]5\s*%/,
  /\b0\s*%/,
  /\bAF\b/,
  /(guinness|heineken|peroni|san miguel|corona|stella|birra moretti|estrella|madri|asahi)\s*0/i,
];

function isNonAlcoholicDrinkName(name) {
  const raw = String(name ?? "");
  const lower = raw.toLowerCase();
  if (!lower.trim()) return false;
  if (NA_BRANDS.some((brand) => lower.includes(brand))) return true;
  return NA_PATTERNS.some((pattern) => pattern.test(raw));
}

const WATER_TERMS = [
  "riverside",
  "river",
  "thames",
  "strand-on-the-green",
  "strand on the green",
  "wapping wall",
  "narrow st",
  "narrow street",
  "upper mall",
  "wharf",
  "dock",
  "canal",
  "waterside",
];

const HERITAGE_TERMS = [
  "victorian",
  "georgian",
  "edwardian",
  "tudor",
  "grade ii listed",
  "grade i listed",
  "oldest pub",
  "dating back",
  "since 18",
  "since 17",
  "since 16",
];

// Compact mirrors of lib/drinkBrands.ts + category tokens — keep pragmatic;
// the slim index only needs soft drink-lens hints, not a full menu DB.
const DRINK_BRAND_HINTS = [
  { id: "guinness", category: "beer", needles: ["guinness"] },
  {
    id: "neck-oil",
    category: "beer",
    needles: ["neck oil", "beavertown", "bevertown"],
  },
  { id: "estrella", category: "beer", needles: ["estrella"] },
  { id: "peroni", category: "beer", needles: ["peroni"] },
  { id: "amstel", category: "beer", needles: ["amstel"] },
  { id: "madri", category: "beer", needles: ["madri", "madrí"] },
  {
    id: "camden-hells",
    category: "beer",
    needles: ["camden hell", "hells lager", "camden hells"],
  },
  {
    id: "birra-moretti",
    category: "beer",
    needles: ["moretti", "birra moretti"],
  },
  { id: "sipsmith", category: "gin", needles: ["sipsmith"] },
  { id: "tanqueray", category: "gin", needles: ["tanqueray"] },
  { id: "bombay-sapphire", category: "gin", needles: ["bombay"] },
  { id: "hendricks", category: "gin", needles: ["hendrick", "hendricks"] },
  { id: "gordon", category: "gin", needles: ["gordon"] },
  { id: "beefeater", category: "gin", needles: ["beefeater"] },
  { id: "absolut", category: "vodka", needles: ["absolut"] },
  { id: "smirnoff", category: "vodka", needles: ["smirnoff"] },
  {
    id: "grey-goose",
    category: "vodka",
    needles: ["grey goose", "gray goose"],
  },
  { id: "belvedere", category: "vodka", needles: ["belvedere"] },
  { id: "ketel-one", category: "vodka", needles: ["ketel one"] },
  { id: "jameson", category: "whisky", needles: ["jameson"] },
  {
    id: "jack-daniels",
    category: "whisky",
    needles: ["jack daniel", "jack daniels"],
  },
  {
    id: "johnnie-walker",
    category: "whisky",
    needles: ["johnnie walker", "johnny walker"],
  },
  { id: "bacardi", category: "rum", needles: ["bacardi"] },
  { id: "captain-morgan", category: "rum", needles: ["captain morgan"] },
  { id: "havana-club", category: "rum", needles: ["havana club"] },
  { id: "prosecco", category: "wine", needles: ["prosecco"] },
  { id: "rioja", category: "wine", needles: ["rioja"] },
  { id: "malbec", category: "wine", needles: ["malbec"] },
  { id: "chardonnay", category: "wine", needles: ["chardonnay"] },
  { id: "negroni", category: "cocktail", needles: ["negroni"] },
  {
    id: "espresso-martini",
    category: "cocktail",
    needles: ["espresso martini"],
  },
  { id: "aperol-spritz", category: "cocktail", needles: ["aperol"] },
  { id: "mojito", category: "cocktail", needles: ["mojito"] },
];

const CATEGORY_HINT_TOKENS = [
  ["wine", ["wine", "prosecco", "champagne", "rioja", "malbec", "chardonnay"]],
  ["whisky", ["whisky", "whiskey", "scotch", "bourbon"]],
  ["gin", ["gin"]],
  ["vodka", ["vodka"]],
  ["rum", ["rum"]],
  [
    "cocktail",
    ["cocktail", "spritz", "negroni", "martini", "margarita", "mojito"],
  ],
  ["shot", ["shot", "shots", "tequila", "sambuca"]],
];

// Soft cuisine tokens (mirrors lib/cuisineTags.ts KNOWN_CUISINE_TAGS).
const CUISINE_HINT_TAGS = [
  "roast",
  "thai",
  "pizza",
  "burger",
  "tapas",
  "italian",
  "indian",
  "steak",
  "grill",
  "pie",
  "fish",
  "kitchen",
  "gastropub",
  "chinese",
  "mexican",
];

// Hand-curated cuisine by stable venue id (mirrors CURATED_CUISINE_BY_VENUE_ID).
const CURATED_CUISINE_BY_VENUE_ID = {
  "venue-1ufn31x": ["roast", "gastropub"],
  "venue-1t8siin": ["gastropub"],
  "venue-xiesdn": ["gastropub"],
  "venue-phqazo": ["gastropub"],
  "venue-15i2wst": ["roast", "gastropub"],
  "venue-16ze6b1": ["roast", "pie"],
  "venue-2e3otf": ["gastropub"],
  "venue-ral8ik": ["burger"],
  "venue-140rjwt": ["tapas"],
  "venue-xmy0sb": ["italian"],
  "venue-17zuc81": ["italian"],
  "venue-11lnj4t": ["steak"],
  "venue-pzbwmw": ["burger", "kitchen"],
  "venue-1226a9v": ["gastropub", "kitchen"],
  "venue-1ie3w8u": ["grill"],
  "venue-11n82fd": ["burger"],
  "venue-1u2v4eh": ["burger"],
  "venue-16s3et4": ["burger"],
  "venue-1y5lg8a": ["pie"],
  "venue-7g6jxt": ["pie"],
  "venue-we3mzn": ["kitchen"],
  "venue-5zogu6": ["kitchen"],
  "venue-1yd70c7": ["gastropub", "roast"],
  "venue-fr71bp": ["gastropub"],
  "venue-gv8lwa": ["gastropub", "fish"],
  "venue-1x50b6d": ["gastropub"],
  "venue-16pnwmm": ["gastropub", "fish"],
  "venue-ekvkuv": ["gastropub"],
  "venue-1d8a5xb": ["gastropub"],
  "venue-fpmfjs": ["gastropub"],
  "venue-133uf6h": ["gastropub", "kitchen"],
  "venue-dbukrn": ["gastropub"],
  "venue-lrlyh8": ["gastropub", "roast"],
  "venue-1sx1vco": ["gastropub"],
  "venue-erabed": ["gastropub"],
};

function normaliseDrinkHaystack(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normaliseDrinkListText(values) {
  return values
    .flatMap((value) => String(value ?? "").split(/[&,;+/]/))
    .map(normaliseDrinkHaystack)
    .filter(Boolean)
    .join(" ; ");
}

function haystackHasCategoryToken(hay, tokens) {
  return tokens.some((token) => {
    const n = normaliseDrinkHaystack(token);
    if (!n) return false;
    if (n.includes(" ")) return hay.includes(n);
    const re = new RegExp(`(^| )${n}( |$)`);
    return re.test(hay);
  });
}

function buildDrinkHints(prices) {
  const categories = new Set();
  const brands = new Set();
  // Semicolons survive in the compact hint so subtype matching cannot bridge
  // adjacent menu items after the full price rows have been left behind.
  const drinkText = normaliseDrinkListText(
    prices.map((price) => price.pint_name),
  );
  const hay = normaliseDrinkHaystack(
    [
      ...prices.map((price) => price.pint_name),
      ...prices.map((price) => price.comment),
      ...prices.map((price) => price.description),
    ].join(" "),
  );

  // Beer is the dataset spine — any pint row implies beer coverage.
  if (prices.some((price) => String(price.pint_name ?? "").trim())) {
    categories.add("beer");
  }
  if (prices.some((price) => truthyFlag(price.cocktails))) {
    categories.add("cocktail");
  }

  for (const [category, tokens] of CATEGORY_HINT_TOKENS) {
    if (haystackHasCategoryToken(hay, tokens)) {
      categories.add(category);
    }
  }

  for (const brand of DRINK_BRAND_HINTS) {
    // Word-boundary brand needles (same approach as category tokens) so short
    // aliases like "jd" do not match inside unrelated words.
    if (
      brand.needles.some((needle) => {
        const n = normaliseDrinkHaystack(needle);
        if (!n) return false;
        if (n.includes(" ")) return hay.includes(n);
        const re = new RegExp(`(^| )${n}( |$)`);
        return re.test(hay);
      })
    ) {
      brands.add(brand.id);
      categories.add(brand.category);
    }
  }

  return {
    drinkCategories: Array.from(categories).sort(),
    drinkBrands: Array.from(brands).sort(),
    drinkText,
  };
}

function cuisineTagsFromHaystack(hay) {
  return CUISINE_HINT_TAGS.filter((tag) => {
    const re = new RegExp(`(?:^|[^a-z])${tag}(?:[^a-z]|$)`);
    return re.test(hay);
  });
}

function buildCuisineHints(venueId, prices) {
  const curated = CURATED_CUISINE_BY_VENUE_ID[venueId] ?? [];
  const hay = normaliseDrinkHaystack(
    [
      prices[0]?.pub_name,
      ...prices.map((price) => price.description),
      ...prices.map((price) => price.comment),
      ...prices.map((price) => price.pint_name),
    ].join(" "),
  );
  const fromText = cuisineTagsFromHaystack(hay);
  const found = new Set([...curated, ...fromText]);
  return CUISINE_HINT_TAGS.filter((tag) => found.has(tag));
}

// Mirrors the curated names in lib/curation.ts. Keep this compact: the slim
// artifact only needs the derived filter booleans, not the display copy.
// Address-qualified keys use `name|token` (token must appear in the address).
const CURATED_VENUES = {
  "prospect of whitby": { nearWater: true, hasHeritage: true },
  "the grapes": { nearWater: true, hasHeritage: true },
  "the dove": { nearWater: true, hasHeritage: true },
  "the old pack horse": { hasHeritage: true },
  "the lamb": { hasHeritage: true },
  "the sun tavern": { hasHeritage: true },
  // "the queens head" is deliberately absent: the entry claimed a
  // photographer's print we could not tie to a pub, and the name-keyed lookup
  // spread that one claim over six different Queens Heads in six boroughs.
  // Removed from lib/curation.ts, and removed here so the flag and the note
  // still agree (__tests__/venuesSlim.test.ts holds them to each other).
  "the queens arms": { hasHeritage: true },
  // Eating Europe guide — heritage rings on first paint (never prices).
  "the mayflower": { nearWater: true, hasHeritage: true },
  "lord wargrave": { hasHeritage: true },
  "ye old mitre": { hasHeritage: true },
  "ye olde mitre": { hasHeritage: true },
  "the albion|barnsbury": { hasHeritage: true },
  "the spaniards inn": { hasHeritage: true },
  "the ship soho": { hasHeritage: true },
  "the grenadier": { hasHeritage: true },
};

function normaliseVenueName(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function lookupCuratedVenue(pubName, address = "") {
  const name = normaliseVenueName(pubName);
  const addr = normaliseVenueName(address);
  for (const [key, value] of Object.entries(CURATED_VENUES)) {
    const pipe = key.indexOf("|");
    if (pipe === -1) continue;
    const base = key.slice(0, pipe);
    const token = key.slice(pipe + 1);
    if (base === name && token && addr.includes(token)) return value;
  }
  return CURATED_VENUES[name] ?? {};
}

function buildCurationHints(prices) {
  const sortedPrices = [...prices].sort((a, b) => {
    const left = a.price_gbp ?? Number.POSITIVE_INFINITY;
    const right = b.price_gbp ?? Number.POSITIVE_INFINITY;
    return left - right;
  });
  const first = sortedPrices[0] ?? prices[0];
  const explicit = lookupCuratedVenue(first.pub_name, first.address ?? "");
  const haystack = [
    first.pub_name,
    first.address,
    ...prices.map((price) => price.description),
    ...prices.map((price) => price.comment),
  ]
    .join(" ")
    .toLowerCase();
  const inferredHeritage =
    explicit.hasHeritage !== true &&
    HERITAGE_TERMS.some((term) => haystack.includes(term));
  // Wikipedia "List of pubs in London" venues carry a sourced heritage note in
  // curation (getVenueCuration). Mirror that here so the build-time slim
  // `hasStory` flag matches the runtime heritage filter — otherwise the map's
  // heritage lens under-counts the Wikipedia-listed pubs.
  //
  // This MUST stay in lock-step with `hasWikipediaList` in lib/curation.ts: a
  // matching row alone is not enough — it also needs a renderable heritage note
  // (a resolvable Wikipedia URL / non-empty citation in `comment`). Without the
  // URL check the slim index sets hasStory=true for venues that render no
  // heritage note, so the flag and the note disagree.
  const wikipediaRow = prices.find((price) =>
    String(price.source_datasets ?? "").includes("wikipedia_london_list"),
  );
  const wikipediaUrl =
    wikipediaRow?.comment?.match(
      /https:\/\/en\.wikipedia\.org\/wiki\/\S+/,
    )?.[0] ?? wikipediaRow?.comment?.replace(/^Wikipedia:\s*/i, "").trim();
  const wikipediaListed = Boolean(wikipediaRow && wikipediaUrl);

  return {
    nearWater:
      explicit.nearWater ?? WATER_TERMS.some((term) => haystack.includes(term)),
    hasStory:
      explicit.hasHeritage === true || inferredHeritage || wikipediaListed,
  };
}

function buildFilterHints(rows, venueId, scrapedIds, drinkSubtypes) {
  // Mirrors groupVenuePrices: a superseded row gives the pub its identity and
  // its story, and nothing it served or charged. An out-of-band row keeps the
  // story; the pin price below reads isBeerPintPriceRow (lib/beerPintServing.ts).
  // Drinks and the canonical flag read the live rows, as `venue.prices` does.
  const first = rows[0];
  const prices = rows.filter(isCurrentVenueRow);
  const livePrices = rows.filter(isLivePriceRow);
  const searchParts = new Set(
    [
      first.pub_name,
      reviewedVenueAddress(first.address, venueId, first.pub_name),
      first.primary_borough,
      first.boroughs_visible,
      ...prices.map((price) => price.pint_name),
    ]
      .map((part) =>
        String(part ?? "")
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean),
  );
  const curation = buildCurationHints(rows);
  const drinkHints = buildDrinkHints(livePrices);
  const cuisineTags = buildCuisineHints(venueId, prices);
  const scraped =
    scrapedIds.has(venueId) ||
    prices.some((price) =>
      /london_chain|greene.?king|nicholson|youngs|eating.?europe/i.test(
        String(price.source_datasets ?? ""),
      ),
    );

  // Stable drink accent for scraped pubs that have no pint-name categories yet,
  // so map pins match the /pubs gallery drink pictures.
  const ACCENT_POOL = [
    "beer",
    "wine",
    "cocktail",
    "whisky",
    "gin",
    "rum",
    "vodka",
    "shot",
  ];
  let drinkCategories = drinkHints.drinkCategories;
  if (scraped && (!drinkCategories || drinkCategories.length === 0)) {
    let hash = 2166136261;
    for (let i = 0; i < venueId.length; i += 1) {
      hash ^= venueId.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    drinkCategories = [ACCENT_POOL[(hash >>> 0) % ACCENT_POOL.length]];
  }

  return {
    searchText: Array.from(searchParts).join(" "),
    amenities: {
      food: prices.some((price) => truthyFlag(price.food)),
      cocktails: prices.some((price) => truthyFlag(price.cocktails)),
      beerGarden: prices.some((price) => truthyFlag(price.beer_garden)),
      liveSports: prices.some((price) => truthyFlag(price.live_sports)),
      ...(prices.some((price) => truthyFlag(price.darts)) ? { darts: true } : {}),
      ...(prices.some((price) => truthyFlag(price.pool)) ? { pool: true } : {}),
      nonAlcoholic:
        prices.some((price) => isNonAlcoholicDrinkName(price.pint_name)) ||
        prices.some((price) => truthyFlag(price.non_alcoholic)),
    },
    curation,
    canonical: livePrices.some(
      (price) => price.is_clean_canonical_app_row === true,
    ),
    ...(scraped ? { scraped: true } : {}),
    ...(drinkCategories.length ? { drinkCategories } : {}),
    ...(drinkHints.drinkBrands.length
      ? { drinkBrands: drinkHints.drinkBrands }
      : {}),
    ...softDrinkHints(drinkSubtypes),
    ...(drinkHints.drinkText ? { drinkText: drinkHints.drinkText } : {}),
    ...(cuisineTags.length ? { cuisineTags } : {}),
  };
}

// --- build -------------------------------------------------------------------

// Enrichment venue ids (Young's / Nicholson's / Greene King) — stamp scraped
// + drink accents even when the underlying pint row is already canonical.
async function readScrapedIds() {
  const scrapedIds = new Set();
  try {
    const enrichmentPath = path.join(
      ROOT,
      "public",
      "data",
      "venue_menu_enrichment.json",
    );
    const enrichment = JSON.parse(await readFile(enrichmentPath, "utf8"));
    for (const id of Object.keys(enrichment?.venues ?? {})) scrapedIds.add(id);
  } catch {
    // Missing enrichment is fine — gazetteer source_datasets still stamps scraped.
  }
  return scrapedIds;
}

async function readBundleRows() {
  try {
    const bundle = JSON.parse(
      await readFile(path.join(DATA_DIR, "uk_prices", "rows.json"), "utf8"),
    );
    if (bundle?.version === undefined && Array.isArray(bundle?.rows)) return bundle.rows;
    return expandUkPriceBundleRows(bundle);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// The soft-drink subtypes a venue's own menu prices, from the UK price bundle's
// listed site-harvest rows: the same rows /soft-drinks-and-water lists. Without
// them the map's soft-drink lens finds none of the pubs that page names, because
// a Coke Zero on a menu never reaches pint_name or drinkText. A missing or
// unreadable bundle hints nothing, so the lens is no wider than its evidence.
export function bundleSlimHints(bundle) {
  const softDrinkSubtypes = new Map();
  if (!Array.isArray(bundle)) return { softDrinkSubtypes, recordedPintVenueIds: null };
  const recordedPintVenueIds = new Set();
  for (const row of parseUkPriceBundleRows(bundle)) {
    if (row.standing !== "estimate" && isLivePintBundleRow(row)) {
      recordedPintVenueIds.add(row.venueId);
    }
    if (
      row.lane !== "site-harvest" || row.standing !== "listed" || row.category !== "soft-drink" ||
      typeof row.drinkSubtype !== "string"
    ) continue;
    const held = softDrinkSubtypes.get(row.venueId) ?? new Set();
    held.add(row.drinkSubtype);
    softDrinkSubtypes.set(row.venueId, held);
  }
  return { softDrinkSubtypes, recordedPintVenueIds };
}

// An unpriced pub carries the median of recorded prices around it when the
// bundle has one, so its pin shows a local figure ahead of the zone median.
export function applySlimLocalEstimates(slim, bundle) {
  if (!Array.isArray(bundle)) return;
  const local = new Map();
  for (const row of parseUkPriceBundleRows(bundle)) {
    if (row.standing === "estimate" && row.category === "beer" && row.basis?.startsWith("nearby:")) local.set(row.venueId, row);
  }
  for (const venue of slim) {
    const row = venue.cheapestPrice === null && (!venue.kind || venue.kind === "pub") ? local.get(venue.id) : null;
    if (row) venue.estimate = { priceGbp: row.priceGbp, basis: row.basis, sampleSize: row.sampleSize, computedAt: row.observedAt };
  }
}

export function slimBundlePriceCoverage(slim, recordedPintVenueIds) {
  if (recordedPintVenueIds === null) return {};
  return {
    bundlePricesChecked: true,
    recordedPintVenueIds: slim
      .filter((venue) => venue.cheapestPrice === null && recordedPintVenueIds.has(venue.id))
      .map((venue) => venue.id),
  };
}

// The priced London pubs that belong to a managed chain, read from the OSM twin's
// operator and website tags and the operator suffix a dataset filed on the name.
// The zone index counts them at a lower weight (lib/chainPubWeight.mjs).
export function slimChainPintVenueIds(slim, ukOsmPubs) {
  const twins = new Map(ukOsmPubs.filter((pub) => pub.curatedRef?.id).map((pub) => [pub.curatedRef.id, pub]));
  return slim
    .filter((venue) => typeof venue.cheapestPrice === "number" && (!venue.kind || venue.kind === "pub"))
    .filter((venue) => {
      const osm = twins.get(venue.id);
      return isManagedChainPub({ website: osm?.website, operator: osm?.operator, brewery: osm?.brewery, name: venue.sourceName ?? venue.name });
    })
    .map((venue) => venue.id);
}

function groupLondonRows(rows) {
  // Group rows by the canonical key. Preserve first-seen order so the first row
  // of a group supplies name/lat/lng/borough — matching groupVenuePrices, whose
  // Map preserves insertion order and reads name/coords/borough off `first`
  // (the first row inserted, not the price-sorted first).
  const grouped = new Map();
  let droppedOob = 0;
  for (const row of rows) {
    const lat = Number(row.latitude);
    const lng = Number(row.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inLondon(lat, lng)) {
      droppedOob += 1;
      continue;
    }
    const key = venueGroupingKey(row);
    const bucket = grouped.get(key);
    if (bucket) bucket.push(row);
    else grouped.set(key, [row]);
  }
  return { grouped, droppedOob };
}

function applyFeatureHints(venue, feature) {
    if (feature.liveSportsSource) venue.filterHints.liveSportsSource = feature.liveSportsSource;
    if (feature.dogsWelcome) venue.filterHints.dogsWelcome = feature.dogsWelcome;
    if (feature.outdoorSeating) venue.filterHints.outdoorSeating = feature.outdoorSeating;
    if (feature.beerGarden) {
      venue.filterHints.amenities.beerGarden = true;
      venue.filterHints.beerGardenSource = feature.beerGarden;
    }
}

export { buildSlimPriceEvidence };

export function slimLocalityField(locality) {
  return locality ? { locality } : {};
}

export function priceDatasetDigestFor(slim, detailText, selectionSources) {
  const identity = createHash("sha256").update(JSON.stringify(slim)).update(detailText);
  for (const source of selectionSources) identity.update(source);
  return identity.digest("base64url").slice(0, 22);
}

async function loadFamousRows(now) {
  const seeds = await Promise.all(FAMOUS_VENUE_PATHS.map(async file => JSON.parse(await readFile(file, "utf8"))));
  // One clock for the filter and the stamp. The famous-venue tests read
  // generatedAt back, so a later day cannot disagree with the rows this build kept.
  // Famous-seed admission reuses the committed stamp unless --refresh advances it.
  // A clock that would drop a shipped famous venue fails before any write.
  let lastSlim = null;
  try {
    lastSlim = JSON.parse(await readFile(SLIM_PATH, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const venueAliases = JSON.parse(await readFile(path.join(ROOT, "public/data/venue_id_aliases.json"), "utf8")).aliases;
  const { builtAt, rows: admittedFamousRows } = famousRowsForRebuild(seeds.flat(), {
    lastSlim,
    removedIds: JSON.parse(await readFile(FAMOUS_VENUE_REMOVED_PATH, "utf8")),
    refreshAt: process.argv.includes("--refresh") ? now : null,
    aliases: venueAliases,
  });
  const famousRows = canonicalFamousRows(admittedFamousRows, venueAliases);
  return { builtAt, venueAliases, famousRows };
}

async function main() {
  const now = buildClock();
  const priceNow = now.getTime();
  const rawText = await readFile(RAW_PATH, "utf8");
  const rows = JSON.parse(rawText);
  if (!Array.isArray(rows)) {
    throw new Error(`Expected an array in ${RAW_PATH}, got ${typeof rows}`);
  }

  const { groupVenuePrices } = await tsImport("../lib/venues.ts", import.meta.url);
  const { applySlimListingPrices } = await tsImport("../lib/slimListedPints.ts", import.meta.url);
  const { canonicalPintPriceInput } = await tsImport("../lib/canonicalPintPriceInput.ts", import.meta.url);
  const { newestVenuePints } = await tsImport("../lib/newestBeerPrice.ts", import.meta.url);
  const canonical = new Map(groupVenuePrices(rows, priceNow).map((venue) =>
    [venue.id, canonicalPintPriceInput(venue, priceNow)]));
  const scrapedIds = await readScrapedIds();
  const bundleRows = await readBundleRows();
  const { softDrinkSubtypes, recordedPintVenueIds } = bundleSlimHints(bundleRows);

  const { grouped, droppedOob } = groupLondonRows(rows);
  if (droppedOob > 0) {
    console.log(`dropped ${droppedOob} row(s) outside Greater London bounds`);
  }

  // Fare-zone table (nearest-station assignment). Load once; each venue is
  // stamped with the zone of its nearest station — an honest approximation,
  // labelled as such in the UI. See scripts/lib/stationZones.mjs.
  const stationZones = await loadStationZones();
  const { builtAt, venueAliases, famousRows } = await loadFamousRows(now);
  const famousPriceBands = typeRelativePriceBands(famousRows);

  const slim = [];
  const nearbyPintNames = new Map();
  const detailLines = [];
  const detailIndex = {
    version: 1,
    detailsFile: "venue_details.jsonl",
    count: 0,
    venues: {},
  };
  let detailOffset = 0;
  const appendDetailArtifact = (id, artifact, rowCount) => {
    const detailLine = `${JSON.stringify(artifact)}\n`;
    const detailLength = Buffer.byteLength(detailLine);
    detailIndex.venues[id] = {
      offset: detailOffset,
      length: detailLength,
      rowCount,
      rowDigest: createHash("sha256").update(detailLine).digest("base64url").slice(0, 22),
    };
    detailOffset += detailLength;
    detailLines.push(detailLine);
  };
  const zoneCounts = {};
  let zoneUnknown = 0;
  for (const [key, groupRows] of grouped) {
    const first = groupRows[0];
    const kind = legacyOsmVenueKind(groupRows);
    const prices = newestVenuePints(groupRows, kind, priceNow);
    const duplicateFamousVenue = famousRows.some(
      (row) =>
        normaliseVenueKeyPart(row.name) ===
          normaliseVenueKeyPart(first.pub_name) &&
        Math.abs(row.lat - Number(first.latitude)) < 0.001 &&
        Math.abs(row.lng - Number(first.longitude)) < 0.001,
    );
    if (duplicateFamousVenue) continue;
    const numericPrices = prices
      .map((p) => p.price_gbp)
      .filter((p) => typeof p === "number" && Number.isFinite(p));
    const cheapestPrice = numericPrices.length
      ? Math.min(...numericPrices)
      : null;
    // The publisher and day both come from the same minimum-price row.
    // A second row at the same price cannot supply this publisher's date.
    const id = stableVenueIdFromKey(key);
    const priceEvidence = buildSlimPriceEvidence(prices, cheapestPrice, (name) => nearbyPintNames.set(id, name));
    const locality = groupRows
      .map((row) => String(row.locality ?? "").trim())
      .find(Boolean);

    const point = verifiedVenuePoint(id);
    const lat = point?.lat ?? Number(first.latitude);
    const lng = point?.lng ?? Number(first.longitude);
    const nearest = nearestStationZone(lat, lng, stationZones);
    const zone = nearest ? nearest.zone : null;
    if (zone === null) zoneUnknown += 1;
    else zoneCounts[zone] = (zoneCounts[zone] ?? 0) + 1;

    const sourceName = String(first.pub_name);
    const name = cleanVenueName(sourceName, id);
    slim.push({
      id,
      kind,
      ...(kind === "bar" ? { legacyOsmBar: true } : {}),
      name,
      ...(name !== sourceName ? { sourceName } : {}),
      lat,
      lng,
      cheapestPrice,
      ...priceEvidence,
      ...(canonical.get(id)?.pence != null ? { fairPint: [canonical.get(id).pence, canonical.get(id).url, canonical.get(id).observedAt] } : {}),
      borough: String(first.primary_borough || ""),
      ...slimLocalityField(locality),
      // Nearest-station fare zone (1–6, occasionally 7–9 at the London edge).
      // null when no station is comparable — kept honest, never bucketed.
      ...(zone !== null ? { zone } : {}),
      filterHints: buildFilterHints(groupRows, id, scrapedIds, softDrinkSubtypes.get(id)),
    });

    // The detail artifact keeps every row: the server groups it through
    // groupVenuePrices, which reads the pub's identity off a superseded row.
    appendDetailArtifact(id, { id, rows: groupRows }, groupRows.length);
  }

  for (const row of famousRows) {
    const nearest = nearestStationZone(row.lat, row.lng, stationZones);
    const famousSlim = {
      id: row.id,
      name: row.name,
      lat: row.lat,
      lng: row.lng,
      cheapestPrice: row.anchor.price,
      borough: row.borough,
      ...(nearest ? { zone: nearest.zone } : {}),
      kind: row.kind,
      priceBand: famousPriceBands.get(row.id),
      anchorLabel: row.anchor.label,
      ...(row.anchor.course ? { anchorCourse: row.anchor.course } : {}),
      anchorObservedAt: row.anchor.observedAt,
      anchorSourceUrl: row.anchor.sourceUrl,
      filterHints: famousVenueFilterHints(row, softDrinkSubtypes.get(row.id)),
    };
    slim.push(famousSlim);
    appendDetailArtifact(
      row.id,
      { id: row.id, famous: { seed: row, slim: famousSlim } },
      1,
    );
  }
  applySlimListingPrices(slim, parseUkPriceBundleRows(bundleRows ?? []), priceNow, nearbyPintNames);
  applySlimLocalEstimates(slim, bundleRows);
  const ukOsmPubs = JSON.parse(await readFile(path.join(ROOT, UK_OSM_PUBS_FILE), "utf8")).pubs;
  const featureHints = buildVenueFeatureHints(
    slim,
    ukOsmPubs,
    JSON.parse(await readFile(path.join(ROOT, "data/osm/facts/london_pub_facts.json"), "utf8")).rows,
    Object.values(readPlacesEnrichmentPacks(ROOT)).flatMap((pack) => pack.venues),
    JSON.parse(await readFile(path.join(ROOT, "data/amenities/london_pub_website_hours_dogs.json"), "utf8")).rows,
    venueAliases,
  );
  for (const venue of slim) {
    // Omit the legacy false sport bit to fit dated source tuples within the
    // unchanged shard ceiling. Explicit negatives stay in liveSportsSource.
    if (!venue.filterHints.amenities.liveSports) delete venue.filterHints.amenities.liveSports;
    const feature = featureHints.get(venue.id);
    if (!feature) continue;
    applyFeatureHints(venue, feature);
  }
  detailIndex.count = detailLines.length;
  const detailText = detailLines.join("");
  // Bind the generated ordered details and actual slim selections, plus the
  // detail reader's selection rules, rather than guessing their inputs.
  const selectionSources = await Promise.all(
    ["lib/venues.ts", "lib/newestBeerPrice.ts", "lib/beerPintServing.ts", "lib/priceRowEligibility.mjs", "lib/legacyPriceEvidence.mjs", "lib/comparablePint.mjs", "lib/nonDrinkMenuItem.mjs", "lib/priceReadDay.mjs"]
      .map((file) => readFile(path.join(ROOT, file))),
  );
  const priceDatasetDigest = priceDatasetDigestFor(slim, detailText, selectionSources);
  detailIndex.priceDatasetDigest = priceDatasetDigest;

  const bundlePriceCoverage = slimBundlePriceCoverage(slim, recordedPintVenueIds);

  // Compact JSON (no whitespace) — the map never reads this file by hand.
  const slimText = JSON.stringify({
    ...buildShardPayload(slim),
    ...bundlePriceCoverage,
    chainPintVenueIds: slimChainPintVenueIds(slim, ukOsmPubs),
    d: priceDatasetDigest,
    generatedAt: builtAt.toISOString(),
  });
  const detailIndexText = JSON.stringify(detailIndex);
  await mkdir(GENERATED_DIR, { recursive: true });
  // The full index serves name resolution, the OG image and by-id consumers.
  // Nearby and the map use subsets of those same rows.
  await writeFile(DETAIL_ROWS_PATH, detailText);
  await writeFile(DETAIL_INDEX_PATH, detailIndexText);
  // --details-only writes just the two gitignored detail files, so CI can
  // validate the committed packs without a rebuild writing over them.
  if (process.argv.includes("--details-only")) {
    console.log(`wrote: ${path.relative(ROOT, DETAIL_ROWS_PATH)}`);
    console.log(`wrote: ${path.relative(ROOT, DETAIL_INDEX_PATH)}`);
    return;
  }
  await writeFile(SLIM_PATH, slimText);
  // Keep names in the separate nearby download, off the map's first paint.
  const nearby = londonNearbyPriceRows(slim, nearbyPintNames);
  await writeFile(path.join(DATA_DIR, LONDON_NEARBY_PRICES_FILE), JSON.stringify({
    ...buildShardPayload([]), ...compactFairPintPayload(nearby), d: priceDatasetDigest,
  }));

  // --- spatially shard the slim index for the map's first paint --------------
  const cells = classifySpatialShards(slim, SPATIAL_GRID);
  const londonCentreCell = spatialCellIndex(51.5074, -0.1278, SPATIAL_GRID);
  const coreId = spatialCellId(
    londonCentreCell.lat,
    londonCentreCell.lon,
    SPATIAL_GRID,
  );
  const manifest = buildSpatialShardManifest(cells, SPATIAL_GRID, coreId);
  manifest.priceDatasetDigest = priceDatasetDigest;
  const coreCell = cells.get(coreId);
  if (!coreCell) throw new Error(`Spatial core cell ${coreId} is missing`);
  const coreText = JSON.stringify({ ...buildShardPayload([]), ...compactFairPintPayload(coreCell.venues), d: priceDatasetDigest });
  await writeFile(path.join(DATA_DIR, CORE_FILE), coreText);

  // The previous borough pack is generated output. Remove only its known
  // venue-slim shard family before writing the new cell family.
  const oldShardFiles = (await readdir(DATA_DIR)).filter(
    (file) => /^venues_slim\.(?!manifest|core)[^.].*\.json$/.test(file),
  );
  await Promise.all(oldShardFiles.map((file) => unlink(path.join(DATA_DIR, file))));

  let spatialBytesTotal = 0;
  const shardReport = [];
  const manifestShard = new Map(manifest.shards.map((shard) => [shard.id, shard]));
  for (const [id, { lat, lon, venues }] of cells) {
    if (id === coreId) continue; // The core keeps its revision key: the page asks before the manifest.
    const payload = hashedShardPayload({ ...buildShardPayload([]), ...compactFairPintPayload(venues), d: priceDatasetDigest });
    manifestShard.get(id).hash = payload.hash;
    const text = JSON.stringify(payload);
    spatialBytesTotal += Buffer.byteLength(text);
    await writeFile(path.join(DATA_DIR, spatialShardFile(lat, lon, SPATIAL_GRID)), text);
    shardReport.push({ slug: id, count: venues.length, bytes: Buffer.byteLength(text) });
  }
  const manifestText = JSON.stringify(manifest);
  await writeFile(path.join(DATA_DIR, MANIFEST_FILE), manifestText);

  const manifestBytes = Buffer.byteLength(manifestText);
  const coreBytes = Buffer.byteLength(coreText);
  const totalShardBytes = manifestBytes + coreBytes + spatialBytesTotal;

  const rawBytes = Buffer.byteLength(rawText);
  const slimBytes = Buffer.byteLength(slimText);
  const detailBytes = Buffer.byteLength(detailText);
  const kb = (bytes) => (bytes / 1024).toFixed(1);
  const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(2);

  console.log(`raw:   ${rows.length} price rows   ${mb(rawBytes)} MB (${rawBytes} bytes)`);
  console.log(`slim:  ${slim.length} venues       ${kb(slimBytes)} KB (${slimBytes} bytes)`);
  console.log(`saved: ${mb(rawBytes - slimBytes)} MB   (slim is ${(100 - (slimBytes / rawBytes) * 100).toFixed(1)}% smaller)`);
  console.log(`wrote: ${path.relative(ROOT, SLIM_PATH)}`);
  console.log(`detail rows: ${slim.length} venues ${mb(detailBytes)} MB (${detailBytes} bytes)`);
  console.log(`wrote: ${path.relative(ROOT, DETAIL_ROWS_PATH)}`);
  console.log(`wrote: ${path.relative(ROOT, DETAIL_INDEX_PATH)}`);

  // Zone coverage (nearest-station fare zone) — stamped per venue above, so the
  // spatial shards inherit it. Logged here, after
  // the shard budgets, as a build-time honesty spot-check.
  const zoneSummary = Object.keys(zoneCounts)
    .map(Number)
    .sort((a, b) => a - b)
    .map((z) => `z${z}:${zoneCounts[z]}`)
    .join(" ");
  console.log(`zones: ${zoneSummary}${zoneUnknown ? ` unknown:${zoneUnknown}` : ""} (nearest-station)`);

  console.log("");
  console.log(`shards: ${cells.size} spatial cell(s), one central compatibility core`);
  console.log(
    `  core compatibility cell: ${coreCell.venues.length} venues   ${kb(coreBytes)} KB   (+ manifest ${kb(manifestBytes)} KB)`,
  );
  for (const { slug, count, bytes } of shardReport) {
    console.log(
      `  ${slug.padEnd(24)} ${String(count).padStart(4)} venues   ${kb(bytes)} KB`,
    );
  }
  console.log(`  core compatibility cell: ${coreId}`);
  console.log(`  TOTAL all shards:  ${kb(totalShardBytes)} KB / ${kb(TOTAL_BUDGET_BYTES)} KB budget`);

  if (coreBytes >= SHARD_BUDGET_BYTES) {
    throw new Error(
      `spatial core cell ${kb(coreBytes)} KB exceeds ${kb(SHARD_BUDGET_BYTES)} KB budget`,
    );
  }
  const oversized = shardReport.filter(({ bytes }) => bytes >= SHARD_BUDGET_BYTES);
  if (oversized.length > 0) {
    throw new Error(
      `spatial shard(s) exceed ${kb(SHARD_BUDGET_BYTES)} KB budget: ${oversized
        .map(({ slug, bytes }) => `${slug} (${kb(bytes)} KB)`)
        .join(", ")}`,
    );
  }
  if (totalShardBytes >= TOTAL_BUDGET_BYTES) {
    throw new Error(
      `total shard payload ${kb(totalShardBytes)} KB exceeds ${kb(TOTAL_BUDGET_BYTES)} KB budget.`,
    );
  }
}

export {
  assertCurrentFamousVenueRows,
  famousRowsForRebuild,
  canonicalFamousRows,
  buildDrinkHints,
  buildCurationHints,
  typeRelativePriceBands,
};

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
