import "server-only";

import pintPages from "@/data/uk_prices/pint_pages.json";
import spooners from "@/data/uk_prices/spooners.json";
import pintchecker from "@/data/uk_prices/pintchecker.json";
import guinnessIndex from "@/data/uk_prices/guinness_index.json";
import centmap from "@/data/uk_prices/centmap_london.json";
import londonPintFinder from "@/data/uk_prices/london_pint_finder.json";
import pinPint from "@/data/uk_prices/pinpint_uk.json";
import getPint from "@/data/uk_prices/getpint_ni.json";
import guinnessMap from "@/data/uk_prices/guinness_map_uk.json";
import pubScene from "@/data/uk_prices/pubscene_uk.json";
import pintIndex from "@/data/uk_prices/pintindex_uk.json";
import pintTracker from "@/data/uk_prices/pint_tracker_ni.json";
import unipints from "@/data/uk_prices/unipints.json";
import whoozgot from "@/data/uk_prices/whoozgot.json";
import { directoryMenuIndex } from "@/lib/harvest/directoryListings";
import cheapestPint from "@/data/uk_prices/cheapestpint.json";
import cheapestPintGaps from "@/data/uk_prices/cheapestpint_gaps.json";
import guinndexRevisits from "@/data/uk_prices/guinndex_revisits.json";
import guinndexCatalogue from "@/data/uk_prices/guinndex.json";
import guinndex from "@/data/uk_prices/guinndex_gaps.json";
import owners from "@/data/uk_prices/curated_listing_owners.json";
import exchange from "@/data/uk_prices/pubexchange_gaps.json";
import east from "@/data/uk_prices/pubwatch_east_of_england_gaps.json";
import london from "@/data/uk_prices/pubwatch_gaps.json";
import northMidlands from "@/data/uk_prices/pubwatch_north_midlands_gaps.json";
import scotland from "@/data/uk_prices/pubwatch_south_scotland_wales_gaps.json";
import southEast from "@/data/uk_prices/pubwatch_south_east_gaps.json";
import southWest from "@/data/uk_prices/pubwatch_south_west_gaps.json";
import wales from "@/data/uk_prices/pubwatch_wales_gaps.json";
import menuWines from "@/data/uk_prices/pubwatch_menu_wines.json";
import revisits from "@/data/uk_prices/pubwatch_revisits.json";
import { listingBundleDrinkFields } from "@/lib/bundleDrinkFields";
import { GUINNDEX_DRINK_LABEL, GUINNDEX_PUBLISHER, GUINNDEX_SERVING, GUINNDEX_SOURCE_ID, guinndexFacts } from "@/lib/harvest/guinndex";
import { harvestSource, isHarvestableDrinkUpdateUrl } from "@/lib/harvest/sourcePolicy";
import type { ReviewedPub } from "@/lib/reviewedListings.server";
import { isValidObservedAt } from "@/lib/priceUpdateRowShape";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

// The rules that decide which published listings a curated pub may show. They read the
// source files and depend on nothing but those files, so the build works every answer out
// (scripts/build_reviewed_listings.ts) and production opens lib/reviewedListings.server.ts.

// The bundle replaces the original OSM id with its curated owner. Keep the
// reviewed joins here so opening one menu never loads the UK map shards.
const directories = directoryMenuIndex(
  [centmap, unipints, whoozgot, pinPint, pintIndex, pintTracker, londonPintFinder, getPint, guinnessMap, pubScene],
  [spooners, pintchecker, guinnessIndex], pintPages,
);
const watchPacks = [menuWines, revisits, london, east, northMidlands, scotland, southEast, southWest, wales];
const watchRefs = new Map(Object.entries(owners["pubwatch-uk"]));
const exchangePages = new Map(Object.entries(owners["pubexchange-uk"]));
const cheapestRefs = new Map(Object.entries(owners["cheapestpint-uk"]));

// A supplement owner alone does not grant access to a whole regional menu.
// Look up the original OSM reference and load only its reviewed source file.
const fullWatchPacks = new Map(
  Object.entries(owners["pubwatch-full-packs"]).flatMap(([pack, refs]) => refs.map(ref => [ref, pack] as const)),
);

async function watchPacksFor(venueId: string) {
  const ref = watchRefs.get(venueId);
  switch (ref && fullWatchPacks.get(ref)) {
    case "london": return [...watchPacks, (await import("@/data/uk_prices/pubwatch.json")).default];
    case "east-of-england": return [...watchPacks, (await import("@/data/uk_prices/pubwatch_east_of_england.json")).default];
    case "north-midlands": return [...watchPacks, (await import("@/data/uk_prices/pubwatch_north_midlands.json")).default];
    case "south-east": return [...watchPacks, (await import("@/data/uk_prices/pubwatch_south_east.json")).default];
    case "south-west": return [...watchPacks, (await import("@/data/uk_prices/pubwatch_south_west.json")).default];
    case "south-scotland-wales": return [...watchPacks, (await import("@/data/uk_prices/pubwatch_south_scotland_wales.json")).default];
    case "wales": return [...watchPacks, (await import("@/data/uk_prices/pubwatch_wales.json")).default];
    default: return watchPacks;
  }
}

// One reviewed Cheapest Pint page per pub. Nothing else in that catalogue is approved.
// The full pack can carry an OSM reference or the curated venue ID.
// The supplement always uses a curated venue ID.
const cheapestPintPages = new Map<string, { ref?: string; pathname: string; full?: boolean }>([
  ...Object.entries(owners["cheapestpint-pages"]).map(([id, pathname]) => [id, { pathname, full: true }] as const),
  ["venue-1mgvg3y", { pathname: "/pub/the-great-harry-(wetherspoon),-7-9-wellington-st,-london,-england-se18-6hl,-uk" }],
  ["venue-lds-khovpd", { pathname: "/pub/old-bar,-lifton-place,-leeds,-ls2-9jz" }],
  ["venue-1belpvq", { pathname: "/pub/the-bodhran,-3-vivian-ave.,-london,-england-nw4-3xe,-uk" }],
  ["venue-kvt1gy", { pathname: "/pub/signature-brew,-unit-15,-blackhorse-ln,-london-e17-5qj,-walthamstow,-e17-5qj,-uk" }],
  ["venue-168ndjw", { pathname: "/pub/crown-&-horseshoes,-15-horseshoe-ln,-enfield,-en2-6pz,-uk" }],
  ["venue-1woz9g0", { pathname: "/pub/crown-&-spectre,-junction-rd,-croydon,-cr2-6rb,-uk" }],
  ["venue-1fc93op", { pathname: "/pub/brewdog-canary-wharf,-unit-17,-2-churchill-pl,-london,-uk" }],
  ["venue-1bzpmdx", { pathname: "/pub/epsom-downs-racecourse,-epsom,-uk" }],
  ["venue-pl5dbu", { ref: "venue-uk-w416068944", pathname: "/pub/the-gatehouse,-london,-england-n6-6db,-uk" }],
  ["bar-cahoots", { pathname: "/pub/cahoots,-13-kingly-ct,-london,-england-w1b-5pw,-uk" }],
  ["venue-mmdx19", { pathname: "/pub/northcote-arms,-110-grove-green-rd,-london,-england-e10-6pl,-uk" }],
  ["venue-rt46p2", { pathname: "/pub/the-county-arms,-trinity-road,-london,-sw18-3sh" }],
  ["venue-yl1a48", { pathname: "/pub/friend-at-hand,-herbrand-street,-london,-wc1n-1hx" }],
]);

// Only these individually reviewed pub pages can supply a Guinness menu entry.
// A match in the nationwide pack alone does not establish menu ownership.
const guinnessPages = new Map(Object.entries(owners["guinndex-uk"]));
const reviewedGuinness = new Map([
  ...guinndexFacts(guinndexCatalogue, guinndexRevisits)
    .filter(({ fact }) => {
      const path = guinnessPages.get(fact.venueId);
      return path && fact.sourceUrl === `https://guinndex.co.uk${path}`;
    })
    .map((page) => [page.fact.venueId, page] as const),
  ...guinndex.rows.map((fact) => [fact.venueId, { fact, pack: guinndex }] as const),
]);

function reviewedGuinnessPint(row: UkPriceBundleRow): boolean {
  const reviewed = reviewedGuinness.get(row.venueId);
  if (!reviewed) return false;
  const { fact, pack } = reviewed;
  const source = harvestSource(GUINNDEX_SOURCE_ID);
  if (!source?.access.allowed || pack.sourceId !== source.id ||
      !row.sourceUrl || !isHarvestableDrinkUpdateUrl(row.sourceUrl)) return false;
  const url = new URL(row.sourceUrl);
  return url.origin === new URL(source.url).origin && /^\/pub\/[a-z0-9-]+$/.test(url.pathname) && !url.hash && !url.search &&
    fact.sourceUrl === row.sourceUrl && fact.priceGbp === row.priceGbp && fact.observedAt === row.observedAt &&
    isValidObservedAt(row.observedAt, Date.parse(pack.readAt)) &&
    row.category === "beer" && row.drinkLabel === GUINNDEX_DRINK_LABEL && fact.drinkLabel === row.drinkLabel &&
    row.servingSize === GUINNDEX_SERVING && fact.servingSize === row.servingSize &&
    row.assumedPint === ("assumedPint" in fact && fact.assumedPint === true ? true : undefined) &&
    listingBundleDrinkFields(fact, "beer").drinkSubtype === row.drinkSubtype;
}

// A Cheapest Pint row is a crowdsourced pint the pub page dates. Only the
// reviewed page, reference and every printed fact together establish it.
function reviewedCheapestPint(venueId: string, row: UkPriceBundleRow): boolean {
  const page = cheapestPintPages.get(venueId);
  if (!page || cheapestRefs.get(venueId) !== page.ref) return false;
  const ref = page.ref ?? venueId;
  const full = page.full || page.ref !== undefined;
  const pack = full ? cheapestPint : cheapestPintGaps;
  if (!full && !(Date.parse(pack.readAt) > Date.parse(cheapestPint.readAt))) return false;
  const source = harvestSource("cheapestpint-uk");
  if (!source?.access.allowed || pack.sourceId !== source.id ||
      pack.source !== source.label || row.publisher !== source.label ||
      !row.sourceUrl || !isHarvestableDrinkUpdateUrl(row.sourceUrl)) return false;
  const url = new URL(row.sourceUrl);
  if (url.origin !== new URL(source.url).origin || url.pathname !== page.pathname || url.search || url.hash ||
      !isValidObservedAt(row.observedAt, Date.parse(pack.readAt))) return false;
  return pack.rows.some((fact) => fact.venueId === ref && fact.sourceUrl === row.sourceUrl &&
    fact.category === "beer" && row.category === fact.category &&
    fact.servingSize === "Pint" && row.servingSize === fact.servingSize &&
    fact.drinkLabel === row.drinkLabel && fact.priceGbp === row.priceGbp && fact.observedAt === row.observedAt &&
    listingBundleDrinkFields(fact, "beer").drinkSubtype === row.drinkSubtype);
}

function reviewedListing(venueId: string, row: UkPriceBundleRow, watch: Awaited<ReturnType<typeof watchPacksFor>>): boolean {
  if (row.venueId !== venueId || row.lane !== "listing-site" || row.standing !== "listed") return false;
  if (directories.matches(row)) return true;
  if (row.publisher === GUINNDEX_PUBLISHER) return reviewedGuinnessPint(row);
  if (cheapestPintPages.has(venueId) && row.publisher === cheapestPint.source) return reviewedCheapestPint(venueId, row);
  // A venue can have reviewed listings from both directories.
  const ref = row.publisher === exchange.source ? undefined : watchRefs.get(venueId);
  const packs = ref ? watch : [exchange];
  const source = harvestSource(ref ? "pubwatch-uk" : "pubexchange-uk");
  if (!source?.access.allowed || row.publisher !== source.label) return false;
  if (!row.sourceUrl || !isHarvestableDrinkUpdateUrl(row.sourceUrl)) return false;
  const url = new URL(row.sourceUrl);
  if (url.origin !== new URL(source.url).origin || url.search || url.hash) return false;

  // The Pub Exchange also carries other publishers. Only its own dated pints
  // were reviewed here. A URL or publisher match alone cannot establish that.
  return packs.some((pack) => {
    if (pack.sourceId !== source.id || pack.source !== row.publisher ||
        !isValidObservedAt(row.observedAt, Date.parse(pack.readAt))) return false;
    return pack.rows.some((fact) => {
      if (fact.venueId !== (ref ?? venueId) || fact.sourceUrl !== row.sourceUrl ||
          fact.category !== row.category || fact.drinkLabel !== row.drinkLabel ||
          fact.servingSize !== row.servingSize || fact.priceGbp !== row.priceGbp ||
          fact.observedAt !== row.observedAt ||
          listingBundleDrinkFields(fact, fact.category).drinkSubtype !== row.drinkSubtype) return false;
      if (ref) {
        // Some wine names end partway through a parenthesised description.
        if (fact.category === "wine" && /\([^)]*$/.test(fact.drinkLabel)) return false;
        return fact.sourceUrl.endsWith(`--${ref.slice("venue-uk-".length)}`);
      }
      return exchangePages.get(venueId) === url.pathname && fact.category === "beer" && fact.servingSize === "Pint" &&
        "priceSource" in fact && fact.priceSource === exchange.source && !("dateBasis" in fact);
    });
  });
}

/** Every pub with a reviewed listing source. */
export const reviewedVenueIds: ReadonlySet<string> = new Set([
  ...directories.venueIds(), ...watchRefs.keys(), ...exchangePages.keys(), ...reviewedGuinness.keys(), ...cheapestPintPages.keys(),
]);

/** Which of a pub's bundle rows were reviewed, by position. Undefined for a pub with no reviewed source. */
export async function reviewListings(venueId: string, held: readonly UkPriceBundleRow[]): Promise<ReviewedPub | undefined> {
  if (!reviewedVenueIds.has(venueId)) return undefined;
  const watch = await watchPacksFor(venueId);
  const rows = held.flatMap((row, at) => reviewedListing(venueId, row, watch) ? [at] : []);
  // A dated pint can displace the page read while its source record remains.
  const pageRead = reviewedGuinness.get(venueId)?.fact.dateBasis === "read" &&
    rows.some((at) => held[at]?.publisher === GUINNDEX_PUBLISHER);
  return pageRead ? { rows, guinnessReadOnly: true } : { rows };
}
