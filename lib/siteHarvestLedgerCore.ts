// Shared site-harvest ledger logic for the operator CLIs.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { isCocktailRecipe } from "@/lib/nonDrinkMenuItem.mjs";
import { hasPrintedLowStrength, namedZeroProduct } from "@/lib/nonAlcoholicDrinks";
import { isCiderLabel } from "@/lib/beerPintServing";
import {
  bundleRowSupersedes,
  ukPriceBundleCollectKey,
  type UkPriceBundleLane,
  type UkPriceBundleRow,
} from "@/lib/ukPriceBundle";

// The price build and the next operator search must see the same published menus.
export const REGION_HARVEST_FILES = [
  "london_scrape.jsonl",
  "towns_scrape.jsonl",
  "operator_menus_2026_12.jsonl",
  "operator_menus_2027_01.jsonl",
  "london_restaurant_menus_2026_12.jsonl",
  "london_cafe_club_menus_2026_12.jsonl",
  "uk_place_menus_2026_12.jsonl",
] as const;

export type SiteHarvestLedgerRow = {
  venueId?: string;
  category?: string;
  priceGbp?: number;
  observedAt?: string;
  sourceUrl?: string;
  name?: string | null;
  host?: string;
  drinkLabel?: string;
  drinkName?: string;
  printedAbv?: number;
  printedStyle?: string;
  servingSize?: string;
  priceColumn?: number;
  menuOnly?: true;
  restaurantSection?: string;
  restaurantTerms?: string;
  robotsDisallowed?: boolean;
};

const SITE_HARVEST_LANE: UkPriceBundleLane = "site-harvest";

const PRINTED_MEASURE_SUFFIX = /^(.*?)\s*(\d{2,3})\s*ml$/i;

const MARKDOWN_HEADING_PREFIX = /^\s*#{1,6}\s+/;

/**
 * A row read from a rendered page before the reader treated Markdown as layout
 * carries the heading's marks in its name ("## Margarita ..."): 284 Greene King
 * rows from the 2026-09-21 rendered read. Drop them the way the reader now
 * does, so the name reads as printed and a re-read lands on the same key. The
 * ledger keeps the line as written, because its audit fingerprints cover it.
 */
function withoutHeadingMarks(row: SiteHarvestLedgerRow): SiteHarvestLedgerRow {
  const field = row.drinkLabel !== undefined ? "drinkLabel" : "drinkName";
  const label = row[field];
  if (typeof label !== "string" || !MARKDOWN_HEADING_PREFIX.test(label)) return row;
  const name = label.replace(MARKDOWN_HEADING_PREFIX, "").trim();
  return name ? { ...row, [field]: name } : row;
}

/**
 * Reviewed labels where the reader glued page headings or navigation text to
 * one drink. Each page states that drink once, at the row's price. The ledger
 * keeps the line as written. Only text around the drink is removed.
 */
const EN_DASH = String.fromCodePoint(0x2013);
const MENU_TEXT_AROUND_ONE_DRINK: ReadonlyArray<{ sourceUrl: string; printed: string; drink: string }> = [
  // The board supplies the brewery separately even when the product name includes it.
  { sourceUrl: "https://www.realalefinder.com/beerboard/?the-lion-tavern-liverpool", printed: "Lancaster Lancaster Blonde", drink: "Lancaster Blonde" },
  { sourceUrl: "https://www.realalefinder.com/beerboard/?the-lion-tavern-liverpool", printed: "Otter Otter Bitter", drink: "Otter Bitter" },
  { sourceUrl: "https://www.realalefinder.com/beerboard/?the-butchers-dog-driffield", printed: "Brennan's Brennan's Irish Stout", drink: "Brennan's Irish Stout" },
  { sourceUrl: "https://www.realalefinder.com/beerboard/?martlet-inn-langford-budville", printed: "Otter Otter Bitter", drink: "Otter Bitter" },
  { sourceUrl: "https://www.realalefinder.com/beerboard/?new-inn-cliffe", printed: "Ossett Ossett Blonde", drink: "Ossett Blonde" },
  { sourceUrl: "https://www.thecurtainsup.co.uk/food-drink/", printed: "Share Menu Share Menu DRAUGHT BEERS AND CIDERS Young's original", drink: "Young's original" },
  { sourceUrl: "https://www.roofeast.com/food-and-drink/roof-east-bars", printed: "st Bars All food & drink Roof East Bars Menu Draught Beer and Cider Madri Pint:", drink: "Madri" },
  { sourceUrl: "https://www.bunchofgrapesborough.co.uk/foodanddrink", printed: "Draughts Guinness", drink: "Guinness" },
  { sourceUrl: "https://www.thejollycoopers.co.uk/menus/", printed: "On Draught Guinness", drink: "Guinness" },
  { sourceUrl: "https://venue5.com/drinks-menu/", printed: `£ 200.00 Draught Beer ${String.fromCodePoint(0x2014)} Pint KingFisher {4.8% ABV}`, drink: "KingFisher {4.8% ABV}" },
  { sourceUrl: "https://theharlequinpub.wordpress.com/beers/", printed: `/pint Jolly Boys’ Brewery Bitter (3.8%) ${EN_DASH} traditional bitter ${EN_DASH}`, drink: `Jolly Boys’ Brewery Bitter (3.8%) ${EN_DASH} traditional bitter` },
  { sourceUrl: "https://theinnathuxley.co.uk/drinks", printed: "pint Berties Best Ale 3.8%", drink: "Berties Best Ale 3.8%" },
];

/** Reviewed lines filed under beer that name another drink. The price stays. */
const NOT_BEER: ReadonlyArray<{ sourceUrl: string; printed: string; category: string }> = [
  { sourceUrl: "https://hermitagebar.com/drink", printed: "Crabbies Ginger Beer", category: "other" },
  { sourceUrl: "https://www.bedfordarms.co.uk/food-drinks/", printed: "Tanqueray Flor di Sevilla 0.0%", category: "alcohol-free" },
  // Cornish Orchards Gold, the list's only cider. A brewery has also used the name for an ale.
  { sourceUrl: "https://www.whiteharthoteluk.co.uk/-/media/sites/pubs-and-hotels/w/the-white-hart-hampton-wick-_-h007/files/global-menu-files/white-hart-hw-drinks-list-2024.pdf", printed: "CORNISH GOLD", category: "other" },
];

function withoutMenuText(row: SiteHarvestLedgerRow): SiteHarvestLedgerRow {
  const field = row.drinkLabel !== undefined ? "drinkLabel" : "drinkName";
  const label = row[field];
  const item = MENU_TEXT_AROUND_ONE_DRINK.find((entry) =>
    entry.sourceUrl === row.sourceUrl && entry.printed === label && label.includes(entry.drink));
  return item ? { ...row, [field]: item.drink } : row;
}

// The archived Lexington list has two “Bottled & Canned Beer” headings.
// Neither names individual containers or volumes. The three drinks which
// also appear on draught already have separate, menu-only column numbers.
const LEXINGTON_PAIRED = new Set(["Signature Haze Machine", "Jubel Peach", "Lucky Saint"]);
const LEXINGTON_PACKAGED = new Set([
  "Augustiner", "Bulmers", "Desperados", "Old Mout", "Schofferhofer Grapefruit", "Warsteiner", "Sol",
  "Arbor Helles", "Signature Studio", "Signature Roadie", "Blue Moon", "Brooklyn Lager", "Pabst Blue Ribbon",
  "Athletic Lager", "Brooklyn Special Effects", "Guinness 0.0%", "Heineken 0.0%", "Lucky Saint IPA",
  "Heaps Normal Another Lager", "Heaps Normal Half Day Hazy", "Heaps Normal Quiet XPA",
]);

function withPublishedPackaging(row: SiteHarvestLedgerRow): SiteHarvestLedgerRow {
  // This page grouped the two packs under Beer and Ciders. Its September read
  // folded both measures into the names and classified London Pride as wine.
  if (row.venueId === "venue-uk-n6374297856" && row.sourceUrl === "https://thebellonthegreen.com/drinks/" &&
      row.observedAt === "2026-09-21T18:25:47.604Z" && row.servingSize === undefined) {
    if (row.category === "wine" && row.drinkLabel === "London Pride 500ml") {
      return { ...row, category: "beer", drinkLabel: "London Pride", servingSize: "500ml", menuOnly: true };
    }
    if (row.category === "beer" && row.drinkLabel === "Magners 568ml") {
      return { ...row, category: "other", drinkLabel: "Magners", servingSize: "568ml", menuOnly: true };
    }
  }
  if (row.venueId !== "venue-uk-w119476480" || row.observedAt !== "2026-11-22T18:50:55.569Z" ||
      row.sourceUrl !== "https://thelexington.co.uk/pdfs/Lexington-Drinks-Menu-JAN-26.pdf" ||
      row.servingSize !== "unknown" ||
      (row.category !== "beer" && row.category !== "alcohol-free") ||
      !row.drinkLabel) return row;
  if (row.priceColumn !== undefined) {
    // Neither amount from a draught / packaged pair can set a budget.
    return LEXINGTON_PAIRED.has(row.drinkLabel) && (row.priceColumn === 1 || row.priceColumn === 2)
      ? { ...row, menuOnly: true }
      : row;
  }
  return LEXINGTON_PACKAGED.has(row.drinkLabel) ? { ...row, servingSize: "Bottle or can" } : row;
}

/**
 * A wine row harvested before servings were read apart carries its glass
 * measure in its name ("Merlot 175ml"). Split it the way the harvester now
 * writes it ("Merlot", 175ml), so a re-read of the same page supersedes the old
 * row instead of standing beside it.
 */
export function normalizeSiteHarvestLedgerRow(input: SiteHarvestLedgerRow): SiteHarvestLedgerRow {
  // The Brompton Road seed linked to the menu at 2 St Thomas Street, SE1 9RS.
  // Correct the owner before collecting prices. The ledger keeps the original read.
  const owner = input.venueId === "venue-1qlbipx" &&
    input.sourceUrl === "https://www.bunchofgrapesborough.co.uk/foodanddrink"
    ? { ...input, venueId: "venue-9x822c", name: "Bunch of Grapes" }
    : input;
  const unmarked = withPublishedPackaging(withoutMenuText(withoutHeadingMarks(owner)));
  const label = unmarked.drinkLabel ?? unmarked.drinkName;
  // Keep the printed serving. The word Zero alone can also be a regular beer name.
  if (unmarked.category === "beer" && typeof label === "string" &&
      (namedZeroProduct(label) || hasPrintedLowStrength(label))) {
    return { ...unmarked, category: "alcohol-free" };
  }
  const notBeer = unmarked.category === "beer" &&
    NOT_BEER.find((entry) => entry.sourceUrl === unmarked.sourceUrl && entry.printed === label);
  if (notBeer) return { ...unmarked, category: notBeer.category };
  if (unmarked.category === "beer" && isCocktailRecipe(label)) return { ...unmarked, category: "cocktail" };
  const row = unmarked.category === "beer" && isCiderLabel(label)
    ? { ...unmarked, category: "other" }
    : unmarked;
  if (row.category !== "wine" || row.servingSize !== undefined) return row;
  const wineLabel = row.drinkLabel ?? row.drinkName;
  if (typeof wineLabel !== "string") return row;
  const match = PRINTED_MEASURE_SUFFIX.exec(wineLabel.trim());
  const name = match?.[1]?.replace(/^[/|\s\u2013\u2014-]+/, "").trim();
  if (!match || !name) return row;
  return {
    ...row,
    ...(row.drinkLabel !== undefined ? { drinkLabel: name } : { drinkName: name }),
    servingSize: `${match[2]}ml`,
  };
}

function resolveSiteHarvestVenueId(
  row: SiteHarvestLedgerRow,
  curatedOwners: ReadonlyMap<string, string>,
): string | null {
  const osmRef =
    typeof row.venueId === "string" ? row.venueId.replace(/^venue-uk-/, "") : null;
  const venueId = (osmRef && curatedOwners.get(osmRef)) || row.venueId;
  return typeof venueId === "string" && venueId.length > 0 ? venueId : null;
}

export function siteHarvestLedgerCollectKey(
  ledgerRow: SiteHarvestLedgerRow,
  curatedOwners: ReadonlyMap<string, string>,
): string | null {
  const row = normalizeSiteHarvestLedgerRow(ledgerRow);
  const venueId = resolveSiteHarvestVenueId(row, curatedOwners);
  if (!venueId || typeof row.category !== "string" || row.category.length === 0) {
    return null;
  }
  const raw = row.drinkLabel ?? row.drinkName;
  return ukPriceBundleCollectKey({
    venueId,
    category: row.category,
    lane: SITE_HARVEST_LANE,
    drinkLabel: typeof raw === "string" ? raw : undefined,
    servingSize: row.servingSize,
    priceColumn: row.priceColumn,
  });
}

function ledgerRowAsBundleRow(
  row: SiteHarvestLedgerRow,
  curatedOwners: ReadonlyMap<string, string>,
): UkPriceBundleRow | null {
  const venueId = resolveSiteHarvestVenueId(row, curatedOwners);
  if (
    !venueId ||
    typeof row.category !== "string" ||
    typeof row.priceGbp !== "number" ||
    typeof row.observedAt !== "string"
  ) {
    return null;
  }
  return {
    venueId,
    name: row.name ?? null,
    category: row.category,
    priceGbp: row.priceGbp,
    lane: SITE_HARVEST_LANE,
    standing: "listed",
    sourceUrl: row.sourceUrl ?? null,
    publisher: row.host ?? null,
    observedAt: row.observedAt,
    basis: null,
    sampleSize: null,
    ...(typeof row.drinkLabel === "string" && row.drinkLabel.trim()
      ? { drinkLabel: row.drinkLabel.trim() }
      : {}),
    ...(row.servingSize !== undefined ? { servingSize: row.servingSize } : {}),
    ...(row.priceColumn !== undefined ? { priceColumn: row.priceColumn } : {}),
    ...(row.menuOnly !== undefined ? { menuOnly: row.menuOnly } : {}),
    ...(row.restaurantSection ? { restaurantSection: row.restaurantSection } : {}),
    ...(row.restaurantTerms ? { restaurantTerms: row.restaurantTerms } : {}),
  };
}

/** The ledger applies the bundle's ordering rule to duplicate keys using the current time. */
export function dedupeSiteHarvestLedgerRows(
  rows: readonly SiteHarvestLedgerRow[],
  curatedOwners: ReadonlyMap<string, string>,
): SiteHarvestLedgerRow[] {
  const held = new Map<string, SiteHarvestLedgerRow>();
  const bundleHeld = new Map<string, UkPriceBundleRow>();

  for (const ledgerRow of rows) {
    const row = normalizeSiteHarvestLedgerRow(ledgerRow);
    const key = siteHarvestLedgerCollectKey(row, curatedOwners);
    if (!key) continue;
    const asBundle = ledgerRowAsBundleRow(row, curatedOwners);
    if (!asBundle) continue;
    const previous = bundleHeld.get(key);
    if (!previous || bundleRowSupersedes(asBundle, previous)) {
      held.set(key, row);
      bundleHeld.set(key, asBundle);
    }
  }

  return [...held.values()].sort((a, b) => {
    const ka = siteHarvestLedgerCollectKey(a, curatedOwners) ?? "";
    const kb = siteHarvestLedgerCollectKey(b, curatedOwners) ?? "";
    return ka.localeCompare(kb);
  });
}

export function parseSiteHarvestLedgerText(text: string): SiteHarvestLedgerRow[] {
  return text
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      try {
        return JSON.parse(line) as SiteHarvestLedgerRow;
      } catch {
        return null;
      }
    })
    .filter((row): row is SiteHarvestLedgerRow => row !== null && typeof row === "object");
}

/** Curated venue id per UK-base OSM ref, matching `scripts/build_uk_price_bundle.mjs`. */
export function loadCuratedUkBaseOwners(root = process.cwd()): Map<string, string> {
  const manifestPath = path.join(root, "public/data/uk_base/manifest.json");
  if (!existsSync(manifestPath)) return new Map();
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    urlPrefix?: string;
    shards?: { id: string }[];
  };
  const owners = new Map<string, string>();
  for (const shard of manifest.shards ?? []) {
    const file = path.join(root, "public", manifest.urlPrefix ?? "data/uk_base", `${shard.id}.json`);
    if (!existsSync(file)) continue;
    const shardData = JSON.parse(readFileSync(file, "utf8")) as {
      pubs?: [string, unknown, unknown, unknown, unknown, string][];
    };
    for (const pub of shardData.pubs ?? []) {
      const osmRef = pub[0];
      const curatedVenueId = pub[5];
      if (typeof curatedVenueId === "string" && curatedVenueId.length > 0) {
        owners.set(osmRef, curatedVenueId);
      }
    }
  }
  return owners;
}

export function siteHarvestLedgerDuplicateKeys(
  rows: readonly SiteHarvestLedgerRow[],
  curatedOwners: ReadonlyMap<string, string>,
): string[] {
  const seen = new Set<string>();
  const dupes: string[] = [];
  for (const row of rows) {
    const key = siteHarvestLedgerCollectKey(row, curatedOwners);
    if (!key) continue;
    if (seen.has(key)) dupes.push(key);
    else seen.add(key);
  }
  return dupes;
}
