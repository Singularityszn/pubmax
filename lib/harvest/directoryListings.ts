import { listingBundleDrinkFields } from "@/lib/bundleDrinkFields";
import { harvestSource, isHarvestableDrinkUpdateUrl, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { isValidObservedAt } from "@/lib/priceUpdateRowShape";
import { branchMenuRows, type BranchMenuPack } from "@/lib/harvest/branchMenuListings";
import { pintPageListings, type PintPagePack } from "@/lib/harvest/pintPageListings";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

export const DIRECTORY_LISTINGS = [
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
  readAt: string;
};

type DirectoryPack = { sourceId: string; source: string; readAt: string; rows: DirectoryPrice[] };

/** The printed age is rounded. Keep the source read separate from the conservative price date. */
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
