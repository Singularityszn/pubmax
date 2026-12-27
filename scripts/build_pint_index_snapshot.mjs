#!/usr/bin/env node
// npm run build:pint-index-snapshot [-- --dry-run]
// The observation window and the last closed UTC month are separate.
// SOURCE_DATE_EPOCH pins the assessment clock for a reproducible build.

import { buildClock } from "./lib/buildClock.mjs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import { boroughNameForPoint, LONDON_BOROUGH_CLASSIFIER_VERSION } from "../lib/londonBoroughPoint.mjs";
import { LONDON_BOROUGH_NAMES, pintIndexLeagueFile, validatePintIndexSnapshot } from "../lib/pintIndex.ts";
import { buildPintIndexSnapshot } from "../lib/pintIndexBuilder.ts";
import { publicPricedDropsByVenue } from "../lib/publicPintDropPrices.server.ts";
import { isSupabaseConfigured } from "../lib/supabase.ts";
import { getVenueIndexSnapshot } from "../lib/venueIndex.ts";
import { getVenuePriceDataset } from "../lib/venuePriceIndex.ts";
import { runtimeBundlePricesForCategory } from "../lib/runtimeBundlePrices.ts";
import { applyListedPint } from "../lib/slimListedPints.ts";
import { ukPriceBundleRowsByVenue } from "../lib/ukPriceBundle.server.ts";
import { getUkNationalPubCatalog } from "../lib/ukNationalPubSearch.server.ts";
import { loadVenueAliasResolver } from "../lib/venueAliases.ts";
import { isPublicRankablePub } from "../lib/venueKindFilters.ts";
import { isVerifiedClosedVenue } from "../lib/verifiedClosedPubs.ts";

const ROOT = process.cwd();
const SNAPSHOT_PATH = path.join(ROOT, "public/data/pint_index_snapshot.json");
const LEAGUE_PATH = path.join(ROOT, "data/pint_index_league.json");
const SLIM_PATH = path.join(ROOT, "public/data/venues_slim.json");
const BOUNDARIES_PATH = path.join(ROOT, "data/london_boroughs_simplified.json");

// The site publishes the Index, and one citation resolves to the Pint Drop's
// own public permalink. Both are facts about this deployment, not about a drop,
// so they are stated here rather than derived inside the builder.
const PUBLISHER = "PUBMAXX";
const SITE_ORIGIN = "https://pubmaxxing.com";
const LICENCE = null;

function die(message) {
  console.error(`build_pint_index_snapshot: ${message}`);
  process.exit(1);
}

/** The slim pin's own pint, or the listing the map puts on a pin without one. */
function mapPintsOf(slimRows, bundleByVenue, now) {
  const pins = new Map(slimRows.map((row) => [row.id, row]));
  for (const [id, rows] of bundleByVenue) {
    const pin = { ...pins.get(id) };
    if (pin.fairPint) continue;
    if (applyListedPint(pin, runtimeBundlePricesForCategory(rows, "beer", now).listed, now)) pins.set(id, pin);
  }
  return [...pins].flatMap(([venueId, { fairPint, priceSource }]) => {
    const [pricePence, sourceUrl, observedAt] = fairPint ?? [];
    return pricePence && sourceUrl && observedAt && priceSource
      ? [{ venueId, pricePence, sourceUrl, observedAt, publisher: priceSource }]
      : [];
  });
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");

  const drops = [...(await publicPricedDropsByVenue("all")).values()].flat();
  if (!isSupabaseConfigured() && !drops.length) {
    const prior = JSON.parse(await readFile(SNAPSHOT_PATH, "utf8"));
    if (prior.sources.some(source => source.kind.endsWith("pint_drop"))) {
      die("a durable store is required to refresh the published Pint Drops");
    }
    console.log("No durable store configured. Reading repository prices only.");
  }
  const [prices, bundle, { index, loadedCities }, aliases] = await Promise.all([
    getVenuePriceDataset(), ukPriceBundleRowsByVenue(), getVenueIndexSnapshot(), loadVenueAliasResolver({ joined: false }),
  ]);
  const catalog = getUkNationalPubCatalog();
  if (catalog.status !== "ready" || aliases.status !== "ready" || !loadedCities.has("london") ||
      bundle.status !== "ready" || !prices.rows.length) die("incomplete price or venue inputs");
  const venues = new Map();
  for (const pub of [...catalog.pubs, ...index.values()]) {
    if (!pub.closed && isPublicRankablePub(pub) && !isVerifiedClosedVenue(pub.id)) venues.set(pub.id, pub);
  }

  // Slim rows omit street addresses. Join the full records by venue ID.
  for (const { id, address } of prices.venues) {
    const venue = venues.get(id);
    if (venue && address) venues.set(id, { ...venue, address });
  }

  const boundaries = JSON.parse(await readFile(BOUNDARIES_PATH, "utf8"));
  const allowedNames = new Set(LONDON_BOROUGH_NAMES);
  const classify = (lat, lng) => boroughNameForPoint(lat, lng, boundaries, allowedNames);

  const clock = buildClock();
  const slim = JSON.parse(await readFile(SLIM_PATH, "utf8"));

  const built = buildPintIndexSnapshot({
    drops,
    prices: prices.rows,
    bundle: [...bundle.byVenue.values()].flat(),
    mapPints: mapPintsOf(slim.rows, bundle.byVenue, clock.getTime()),
    canonical: aliases.canonical,
    venues,
    classify,
    generatedAt: clock.toISOString(),
    classification: {
      version: LONDON_BOROUGH_CLASSIFIER_VERSION,
      method: "point_in_polygon",
      sourceArtifact: "data/london_boroughs_simplified.json",
      licence: "Open Government Licence v3.0",
    },
    publisher: PUBLISHER,
    dropUrl: (dropId) => `${SITE_ORIGIN}/p/${dropId}`,
    licence: LICENCE,
  });

  if (!built.snapshot.observationWindow) die("no dated London pints found");
  const validation = validatePintIndexSnapshot(built.snapshot);
  if (!validation.ok) {
    die(`the built snapshot fails its own contract:\n  ${validation.errors.join("\n  ")}`);
  }

  console.log(`merged ${built.duplicateVenueCount} duplicate venue IDs`);
  const dropped = built.examined - built.published;
  console.log(
    `read ${built.examined} prices, published ${built.published}, dropped ${dropped}, status ${built.snapshot.status}`,
  );
  for (const row of built.snapshot.excluded) {
    console.log(`  excluded ${row.observationCount}: ${row.reason}`);
  }

  if (dryRun) {
    console.log("dry run: nothing was written");
    return;
  }
  await writeFile(SNAPSHOT_PATH, `${JSON.stringify(built.snapshot)}\n`, "utf8");
  await writeFile(LEAGUE_PATH, `${JSON.stringify(pintIndexLeagueFile(built.snapshot))}\n`, "utf8");
  console.log(`wrote ${path.relative(ROOT, SNAPSHOT_PATH)} and ${path.relative(ROOT, LEAGUE_PATH)}`);
}

main().catch((error) => {
  die(error instanceof Error ? error.stack ?? error.message : String(error));
});
