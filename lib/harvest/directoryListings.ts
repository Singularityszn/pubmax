import { listingBundleDrinkFields } from "@/lib/bundleDrinkFields";
import { harvestSource, isHarvestableDrinkUpdateUrl, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { isValidObservedAt } from "@/lib/priceUpdateRowShape";
import { branchMenuRows, type BranchMenuPack } from "@/lib/harvest/branchMenuListings";
import { pintPageListings, type PintPagePack } from "@/lib/harvest/pintPageListings";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

export const DIRECTORY_LISTINGS = [
  { sourceId: "pint-tracker-ni", publisher: "Pint Tracker", file: "pint_tracker_ni.json" },
  { sourceId: "pinpint-uk", publisher: "PinPint", file: "pinpint_uk.json" },
  { sourceId: "unipints-uk", publisher: "UniPints", file: "unipints.json" },
  { sourceId: "whoozgot-uk", publisher: "WhoozGot", file: "whoozgot.json" },
] as const;

type DirectoryPrice = {
  venueId: string;
  sourceUrl: string;
  drinkLabel: string;
  servingSize: string;
  category: string;
  priceGbp: number;
  observedAt: string;
  checkedAge: string;
  currency?: string;
  receiptSha256?: string;
  basis?: string;
  reportCount?: number;
  osmId?: string;
  readAt: string;
};

type DirectoryPack = { sourceId: string; source: string; readAt: string; rows: DirectoryPrice[] };

function ukReportMatches(sourceId: string, row: DirectoryPrice, path: string) {
  if (row.currency !== "GBP" || !/^[a-f0-9]{64}$/.test(row.receiptSha256 ?? "")) return false;
  if (sourceId === "pint-tracker-ni") {
    return path !== "/pubs/northern-ireland" && row.basis === "pint" && row.category === "beer" && row.servingSize === "Pint";
  }
  const osm = /^(node|way|relation)\/(\d+)$/.exec(row.osmId ?? "");
  if (!osm) return false;
  const ref = osm[1]![0]! + osm[2]!;
  if (!path.endsWith("-osm" + ref + "/") || (row.venueId.startsWith("venue-uk-") && row.venueId !== "venue-uk-" + ref)) return false;
  if (row.basis === "named") return row.servingSize === "Not stated";
  return row.basis === "pint" && row.reportCount === 1 && row.category === "beer" &&
    row.drinkLabel === "Beer" && row.servingSize === "Pint";
}

/** Keep the reported date or conservative age separate from the page read. */
export function directoryPriceRows(pack: DirectoryPack, sourceId: string): DirectoryPrice[] {
  const source = harvestSource(sourceId);
  if (!source?.access.allowed || source.kind !== "price-listing" || pack.sourceId !== sourceId ||
      pack.source !== source.label || !Array.isArray(pack.rows)) return [];
  const readAt = Date.parse(pack.readAt);
  return pack.rows.filter((row) => {
    if (!row.venueId || !row.drinkLabel?.trim() || !row.servingSize?.trim() ||
        !Number.isFinite(row.priceGbp) || row.priceGbp <= 0 || !row.checkedAge?.trim() ||
        !isValidObservedAt(row.readAt, readAt) || !isValidObservedAt(row.observedAt, Date.parse(row.readAt)) ||
        !isHarvestableDrinkUpdateUrl(row.sourceUrl)) return false;
    try {
      const url = openDataSourceUrl(sourceId, row.sourceUrl);
      if (url.search || url.hash) return false;
      if (sourceId === "pinpint-uk" || sourceId === "pint-tracker-ni") return ukReportMatches(sourceId, row, url.pathname);
      return sourceId === "unipints-uk"
        ? /^\/(?:pubs|pints)\/[a-z0-9-]+\/?$/.test(url.pathname) && row.servingSize === "Pint"
        : sourceId === "whoozgot-uk" && /^\/venue\/[a-z0-9-]+\/?$/.test(url.pathname);
    } catch {
      return false;
    }
  });
}

type MenuFact = Omit<DirectoryPrice, "readAt" | "checkedAge" | "servingSize"> & { servingSize?: string };

type Quote = Pick<UkPriceBundleRow, "sourceUrl" | "drinkLabel" | "category" | "servingSize" | "priceGbp" | "observedAt">;

function quoteKey(publisher: string, fact: Quote, subtype?: string): string {
  return JSON.stringify([publisher, fact.sourceUrl, fact.drinkLabel, fact.category, fact.servingSize,
    fact.priceGbp, fact.observedAt, subtype]);
}

/** Index the reviewed facts once, then match a venue's bundle rows in linear time. */
export function directoryMenuIndex(packs: DirectoryPack[], menus: BranchMenuPack[] = [], pages?: PintPagePack) {
  const byVenue = new Map<string, Set<string>>();
  const subtypeCache = new Map<string, string | null>();
  function add(publisher: string, rows: MenuFact[]) {
    for (const fact of rows) {
      if (fact.venueId.startsWith("venue-uk-")) continue;
      const accepted = byVenue.get(fact.venueId) ?? new Set<string>();
      const { drinkSubtype } = listingBundleDrinkFields(fact, fact.category, subtypeCache);
      accepted.add(quoteKey(publisher, fact, drinkSubtype));
      byVenue.set(fact.venueId, accepted);
    }
  }
  for (const pack of packs) add(pack.source, directoryPriceRows(pack, pack.sourceId));
  if (pages) add(pages.source, pintPageListings(pages));
  for (const pack of menus) add(pack.source, branchMenuRows(pack, pack.sourceId, true));
  return {
    has: (venueId: string) => byVenue.has(venueId),
    matches: (row: UkPriceBundleRow) => {
      if (row.lane !== "listing-site" || row.standing !== "listed" || !row.publisher ||
          !row.sourceUrl || !row.drinkLabel) return false;
      return byVenue.get(row.venueId)?.has(quoteKey(row.publisher, row, row.drinkSubtype)) ?? false;
    },
  };
}
