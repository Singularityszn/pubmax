// Static JSON overlay for curated menu / order / category-tile links.
// Applied on the venue DETAIL path only — never on the slim map index.
// Missing or malformed files degrade to an empty map (never throw).

import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { firstBookingUrl } from "@/lib/bookingUrl";
import { firstHttp, firstHttps } from "@/lib/httpUrl";
import { mapSearchPostcode } from "@/lib/mapSearchIndex";
import type { Venue } from "@/lib/venues";
import { VENUE_MENU_ENRICHMENT_FILE } from "@/lib/venueMenuEnrichmentFile.mjs";

export type VenueMenuCategoryTile = {
  id: string;
  label: string;
  hint?: string;
  href?: string;
  imageUrl?: string;
};

export type VenueMenuEnrichmentRecord = {
  source?: string;
  menuUrl?: string;
  orderUrl?: string;
  bookingUrl?: string;
  allergyInfoUrl?: string;
  categoryTiles?: VenueMenuCategoryTile[];
};

export type VenueMenuEnrichmentFile = {
  version: 1;
  venues: Record<string, VenueMenuEnrichmentRecord>;
};

const DEFAULT_PATH = path.join(
  /* turbopackIgnore: true */ process.cwd(),
  VENUE_MENU_ENRICHMENT_FILE,
);

let enrichmentPath = DEFAULT_PATH;
let cachedIndex: ReadonlyMap<string, VenueMenuEnrichmentRecord> | undefined;
let pendingIndex: Promise<ReadonlyMap<string, VenueMenuEnrichmentRecord>> | undefined;

function isTestRuntime(): boolean {
  return (
    process.env.NODE_ENV === "test" ||
    Boolean(process.env.VITEST) ||
    Boolean(process.env.VITEST_WORKER_ID)
  );
}

function sanitizeCategoryTiles(
  tiles: VenueMenuCategoryTile[] | undefined,
): VenueMenuCategoryTile[] | undefined {
  if (!Array.isArray(tiles)) return undefined;
  const out: VenueMenuCategoryTile[] = [];
  for (const tile of tiles) {
    if (!tile || typeof tile !== "object") continue;
    const id = typeof tile.id === "string" ? tile.id.trim() : "";
    const label = typeof tile.label === "string" ? tile.label.trim() : "";
    if (!id || !label) continue;
    const href = firstHttps(tile.href) || undefined;
    const imageUrl = firstHttp(tile.imageUrl) || undefined;
    const hint =
      typeof tile.hint === "string" && tile.hint.trim() ? tile.hint.trim() : undefined;
    out.push({
      id,
      label,
      ...(hint ? { hint } : {}),
      ...(href ? { href } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

// These garden links point to different premises than the pub on the map.
const otherGardenSites = new Map([
  ["venue-1qlbipx", "bunchofgrapesborough.co.uk"],
  ["venue-zm0w3g", "thenightingalebalham.co.uk"],
  ["venue-194uq0b", "leatherbottlepub.co.uk"],
  ["venue-tdvny4", "grangeealing.co.uk"],
]);

function wrongGardenSite(id: string, url?: string): boolean {
  const otherHost = otherGardenSites.get(id);
  const href = otherHost && firstHttp(url);
  return !!href && new URL(href).hostname.replace(/^www\./, "") === otherHost;
}

function isGardenSite(record: VenueMenuEnrichmentRecord): boolean {
  return record.source === "youngs.co.uk" && Array.isArray(record.categoryTiles) &&
    record.categoryTiles.some((tile) => tile?.id === "garden-1" && tile.href === record.menuUrl);
}

/**
 * Load the curated enrichment index. Defensive: missing/malformed → empty Map.
 */
export async function loadVenueMenuEnrichmentIndex(): Promise<
  ReadonlyMap<string, VenueMenuEnrichmentRecord>
> {
  if (cachedIndex) return cachedIndex;
  // Lookups that arrive together share one read instead of each parsing the file.
  pendingIndex ??= readEnrichmentIndex().finally(() => {
    pendingIndex = undefined;
  });
  return pendingIndex;
}

async function readEnrichmentIndex(): Promise<
  ReadonlyMap<string, VenueMenuEnrichmentRecord>
> {
  try {
    const raw = await readFile(
      /* turbopackIgnore: true */ enrichmentPath,
      "utf8",
    );
    const parsed = JSON.parse(raw) as VenueMenuEnrichmentFile;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.version !== 1 ||
      typeof parsed.venues !== "object" ||
      parsed.venues === null ||
      Array.isArray(parsed.venues)
    ) {
      // Malformed but readable — don't permanently cache so a corrected file
      // can be picked up on the next call without a server restart.
      return new Map();
    }
    const map = new Map<string, VenueMenuEnrichmentRecord>();
    for (const [id, record] of Object.entries(parsed.venues)) {
      if (record && typeof record === "object" && !Array.isArray(record)) {
        if (!isGardenSite(record)) {
          map.set(id, record);
          continue;
        }
        if (wrongGardenSite(id, record.menuUrl)) continue;
        // A garden guide lists pub websites, not menus. Only offer a checked menu on the same site.
        const menu = officialMenus.get(id);
        const website = firstHttps(record.menuUrl);
        const menuUrl = menu && website && new URL(menu.url).origin === new URL(website).origin
          ? menu.url : undefined;
        map.set(id, { ...record, menuUrl });
      }
    }
    cachedIndex = map;
    return cachedIndex;
  } catch {
    // Transient read/parse error — don't cache so the next request retries.
    return new Map();
  }
}

/** Merge a single enrichment record onto a venue (pure; never invents URLs). */
export function applyVenueMenuEnrichment(
  venue: Venue,
  record?: VenueMenuEnrichmentRecord | null,
): Venue {
  const bookingLink = firstBookingUrl(record?.bookingUrl, venue.bookingLink)
    || (venue.bookingLink ? firstBookingUrl(...venue.prices.map((row) => row.booking_link)) : "");
  if (!record) return bookingLink === venue.bookingLink ? venue : { ...venue, bookingLink };

  const menuUrl = firstHttps(record.menuUrl, venue.menuUrl) || undefined;
  const orderUrl = firstHttp(record.orderUrl) || undefined;
  const allergyInfoUrl = firstHttp(record.allergyInfoUrl) || undefined;
  const categoryTiles = sanitizeCategoryTiles(record.categoryTiles);

  const next = { ...venue };
  delete next.menuUrl;
  return {
    ...next,
    bookingLink,
    ...(menuUrl ? { menuUrl } : {}),
    ...(orderUrl ? { orderUrl } : {}),
    ...(allergyInfoUrl ? { allergyInfoUrl } : {}),
    ...(categoryTiles ? { categoryTiles } : {}),
  };
}

// Link-only editorial checks. The harvested menu index also marks pubs as scraped
// in the slim map and seeds future crawls. A link alone establishes neither.
const officialMenus = new Map<string, { postcode: string; streetNumber?: string; url: string }>([
  ["venue-o6mz8c", { postcode: "E15 4BQ", streetNumber: "47", url: "https://kingeddies.co.uk/home/menu/" }],
  ["venue-jo9s88", { postcode: "E11 3AA", streetNumber: "692", url: "https://www.theoldcrownleytonstone.co.uk/drink/" }],
  ["venue-ocw2c1", { postcode: "SE1 7DZ", streetNumber: "53", url: "https://www.thepineapple.pub/menu-1" }],
  ["venue-q92xb4", { postcode: "HA1 3EF", streetNumber: "30", url: "https://www.castleharrow.com/main-menu" }],
  ["venue-16xmzi7", { postcode: "EC4M 7DE", streetNumber: "42", url: "https://www.greeneking.co.uk/pubs/greater-london/ye-olde-london/menu" }],
  ["venue-15v64k2", { postcode: "SW5 9RL", streetNumber: "123", url: "https://www.greeneking.co.uk/pubs/greater-london/earls-court-tavern/menu" }],
  ["venue-qky1h5", { postcode: "N1 1RL", streetNumber: "207", url: "https://www.greeneking.co.uk/pubs/greater-london/hope-and-anchor/menu" }],
  ["venue-w9me9i", { postcode: "SW3 4PL", streetNumber: "119", url: "https://www.greeneking.co.uk/pubs/greater-london/chelsea-potter/menu" }],
  ["venue-11bllvc", { postcode: "WC2E 8RF", streetNumber: "40", url: "https://www.greeneking.co.uk/pubs/greater-london/punch-and-judy/menu" }],
  ["venue-1qwm0di", { postcode: "EC1A 4ER", streetNumber: "61", url: "https://www.greeneking.co.uk/pubs/greater-london/lord-raglan/menu" }],
  ["venue-fr71bp", { postcode: "WC1B 3BA", streetNumber: "49", url: "https://www.greeneking.co.uk/pubs/greater-london/museum-tavern/menu" }],
  ["venue-11lxzu", { postcode: "SE10 9PD", url: "https://www.cuttysarkse10.co.uk/food-drink" }],
  ["venue-1sbjuy5", { postcode: "KT2 7PX", url: "https://www.thealbertkingston.co.uk/menus" }],
  ["venue-1hz0avt", { postcode: "W12 9AZ", url: "https://www.theeaglew12.co.uk/food-drink" }],
  ["venue-x8tw9t", { postcode: "SW6 1LY", url: "https://www.cocktavern.co.uk/food-and-drinks" }],
  ["venue-17qpap6", { postcode: "W5 5EX", url: "https://www.newinnealing.com/food-and-drink" }],
  ["venue-1dafrop", { postcode: "N1 8PZ", url: "https://www.thenarrowboatpub.com/food-and-drink" }],
  ["venue-jxen6y", { postcode: "N1 9HF", url: "https://www.thecastleislington.co.uk/food-and-drink" }],
  ["venue-1ho4ruu", { postcode: "E3 5SN", url: "https://www.thecrownbow.co.uk/food-and-drink" }],
  ["venue-17nbxyh", { postcode: "E3 2DA", url: "https://www.thecoborn.co.uk/food-drink" }],
  ["venue-1lf3cw", { postcode: "SE1 9JH", url: "https://www.foundersarms.co.uk/food-drink" }],
  ["venue-1k5hygo", { postcode: "SW15 3NG", url: "https://www.greenmanputney.co.uk/food-and-drink" }],
  ["venue-163qaii", { postcode: "TW7 5BQ", url: "https://www.coachandhorsesisleworth.co.uk/food-and-drink/" }],
  ["venue-x2hh3d", { postcode: "W6 9TD", url: "https://www.oldshiphammersmith.co.uk/food-and-drink" }],
  ["venue-6ayczf", { postcode: "SW6 2SU", url: "https://www.watersideimperialwharf.co.uk/food-and-drink" }],
  ["venue-1g8dzkx", { postcode: "SE3 9FW", url: "https://www.thedepotpub.co.uk/food-drink/" }],
  ["venue-ai2xg7", { postcode: "SE18 6GH", url: "https://www.dialarch.com/food-drink" }],
  ["venue-1drd13s", { postcode: "SE12 0AJ", url: "https://www.thecrownlee.co.uk/food-drink/" }],
  ["venue-2k9hok", { postcode: "N1 2NS", url: "https://www.thecanonbury.co.uk/food-drink" }],
  ["venue-m40xal", { postcode: "NW3 2PN", url: "https://www.roebuckhampstead.com/food-drink" }],
  ["venue-4zg2be", { postcode: "NW5 2ED", url: "https://www.thelionandunicornnw5.co.uk/food-and-drinks" }],
  ["venue-t3ii33", { postcode: "E2 7DP", url: "https://www.owlandpussycatshoreditch.com/food-drink" }],
  ["venue-fek62b", { postcode: "E20 1GL", url: "https://www.thecowwestfield.co.uk/food-and-drink" }],
  ["venue-mjwf9q", { postcode: "E1 6DW", url: "https://www.thegrocerspitalfields.co.uk/food-drink" }],
  ["venue-14rduxi", { postcode: "E5 9RB", url: "https://www.princessofwalesclapton.co.uk/food-and-drinks" }],
  ["venue-1qlbipx", { postcode: "SW3 1LA", url: "https://www.greeneking.co.uk/pubs/greater-london/bunch-of-grapes/menu" }],
  ["venue-1e0mpj3", { postcode: "W1S 2AZ", url: "https://www.windmillmayfair.co.uk/food-and-drink/" }],
  ["venue-1vteszv", { postcode: "SW1E 5JA", url: "https://www.thephoenixinvictoria.co.uk/food-drink" }],
  ["venue-1v1wfs4", { postcode: "SE1 3UB", url: "https://www.woolpackbar.com/food-drink" }],
  ["venue-zfg366", { postcode: "EC3V 1LR", url: "https://www.lambtavernleadenhall.com/food-drink" }],
  ["venue-18v1yz", { postcode: "SW18 1TS", url: "https://www.thewaterfrontlondon.co.uk/food-and-drink" }],
  ["venue-efr0wp", { postcode: "SW18 1TB", url: "https://www.theship.co.uk/food-and-drink" }],
  ["venue-11jcflg", { postcode: "SW13 0NR", url: "https://www.whitehartbarnes.co.uk/food-and-drinks" }],
  ["venue-rt46p2", { postcode: "SW18 3SH", url: "https://www.countyarms.co.uk/food-drink" }],
  ["venue-19pzh7p", { postcode: "SW12 9AN", url: "https://www.devonshirebalham.co.uk/food-and-drink" }],
  ["venue-wdjlp", { postcode: "SW18 4LB", url: "https://www.kingsarmswandsworth.co.uk/food-and-drinks" }],
  ["venue-10j13wn", { postcode: "TW9 3BH", url: "https://www.coachhotelkew.co.uk/food-drink/" }],
  ["venue-zm0w3g", { postcode: "E11 2EY", url: "https://www.nightingaleonthegreen.co.uk/menu/" }],
  ["venue-fejqqd", { postcode: "NW1 0QT", url: "https://www.theconstitutioncamden.co.uk/food-drink" }],
  ["venue-194uq0b", { postcode: "SW19 3NW", url: "https://www.greeneking.co.uk/pubs/greater-london/leather-bottle/menu" }],
  ["venue-9e93hd", { postcode: "SE18 6GH", url: "https://www.theguardhousewoolwich.co.uk/food-and-drink/" }],
  ["venue-14alocj", { postcode: "SE10 8RT", url: "https://www.richardthefirst.co.uk/menus" }],
  ["venue-dmtau6", { postcode: "W8 5NP", url: "https://www.greeneking.co.uk/pubs/greater-london/goat-tavern/menu" }],
  ["venue-veok33", { postcode: "BR1 1PG", url: "https://www.swanandmitrebromley.co.uk/food" }],
  ["venue-vbg6y4", { postcode: "SW17 8BH", url: "https://highpress25.co.uk/pub/rose-crown/" }],
  ["venue-e4ezbd", { postcode: "N22 7SS", url: "https://www.thestartinggate.co.uk/menus/food" }],
  ["venue-13xdb1p", { postcode: "SW11 1SY", url: "https://www.theploughstjohnshill.co.uk/food-drink" }],
  ["venue-flflsf", { postcode: "N6 4AA", url: "https://thewrestlershighgate.com/kitchen/" }],
  ["venue-g13t28", { postcode: "SW18 1TF", url: "https://www.almawandsworth.com/food-drink/" }],
  ["venue-ef5fl6", { postcode: "N6 5BA", url: "https://thewinchesterhighgate.co.uk/food/" }],
  ["venue-134mpdk", { postcode: "SW7 4RB", url: "https://www.greeneking.co.uk/pubs/greater-london/gloucester-arms/menu" }],
  ["venue-1mxl99f", { postcode: "SW11 3AA", url: "https://www.thedukeofcambridge.com/food-and-drink/" }],
  ["venue-rks0cf", { postcode: "SW11 1NT", url: "https://www.thenorthcote.co.uk/menus" }],
  ["venue-ejcaqb", { postcode: "SW11 1HG", url: "https://www.themerchantbattersea.com/menus" }],
]);

/** Detail-path helper: load index + apply for this venue id. */
export async function enrichVenueForDetail(venue: Venue): Promise<Venue> {
  const index = await loadVenueMenuEnrichmentIndex();
  const record = index.get(venue.id);
  // Leave editorial menus for the postcode check after address enrichment.
  if (record?.source === "youngs.co.uk" && record.menuUrl === officialMenus.get(venue.id)?.url) {
    return applyVenueMenuEnrichment(venue, { ...record, menuUrl: undefined });
  }
  return applyVenueMenuEnrichment(venue, record);
}

export function officialMenuUrl(venue: Venue): string | undefined {
  const menu = officialMenus.get(venue.id);
  if (!menu || mapSearchPostcode(venue.address) !== menu.postcode) return undefined;
  if (menu.streetNumber && venue.address.trim().split(/[\s,]/, 1)[0] !== menu.streetNumber) return undefined;
  return menu.url;
}

function withoutOtherGardenDetails(venue: Venue): Venue {
  if (!otherGardenSites.has(venue.id)) return venue;

  // The chain seed also copied the garden blurb into some heritage notes.
  const seedCopy = /^(?:Young's pub with a beer garden .*youngs\.co\.uk garden guides\.|youngs pub from scrape \+ OSM geocode\.)$/;
  const dropNote = seedCopy.test(venue.curation.heritageNote ?? "");
  return {
    ...venue,
    website: wrongGardenSite(venue.id, venue.website) ? "" : venue.website,
    description: seedCopy.test(venue.description) ? "" : venue.description,
    ...(dropNote ? { curation: { ...venue.curation, heritageNote: undefined }, hasStory: false } : {}),
  };
}

export function applyOfficialMenu(venue: Venue): Venue {
  const detail = withoutOtherGardenDetails(venue);
  if (detail.menuUrl) return detail;
  const menuUrl = officialMenuUrl(detail);
  return menuUrl ? { ...detail, menuUrl } : detail;
}

export function resetVenueMenuEnrichmentCacheForTests(): void {
  if (!isTestRuntime()) return;
  cachedIndex = undefined;
  pendingIndex = undefined;
  enrichmentPath = DEFAULT_PATH;
}

export function setVenueMenuEnrichmentPathForTests(file: string): void {
  if (!isTestRuntime()) return;
  cachedIndex = undefined;
  pendingIndex = undefined;
  enrichmentPath = file;
}
