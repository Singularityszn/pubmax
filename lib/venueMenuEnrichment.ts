// Static JSON overlay for curated menu / order / category-tile links.
// Applied on the venue DETAIL path only — never on the slim map index.
// Missing or malformed files degrade to an empty map (never throw).

import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { firstHttp, firstHttps } from "@/lib/httpUrl";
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
        map.set(id, record);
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
  if (!record) return venue;

  const bookingLink = firstHttp(record.bookingUrl, venue.bookingLink);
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
const officialMenus = new Map([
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
  return applyVenueMenuEnrichment(venue, index.get(venue.id));
}

export function officialMenuUrl(venue: Venue): string | undefined {
  const menu = officialMenus.get(venue.id);
  return menu && venue.address?.toUpperCase().includes(menu.postcode) ? menu.url : undefined;
}

export function applyOfficialMenu(detail: Venue): Venue {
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
