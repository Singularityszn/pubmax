import { listingBundleDrinkFields } from "@/lib/bundleDrinkFields";
import { harvestSource, isHarvestableDrinkUpdateUrl, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { isValidObservedAt } from "@/lib/priceUpdateRowShape";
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

/** A curated menu can display only the exact observations reviewed for its own venue. */
export function directoryMenuIndex(packs: DirectoryPack[]) {
  const byVenue = new Map<string, { fact: DirectoryPrice; publisher: string }[]>();
  for (const pack of packs) {
    for (const fact of directoryPriceRows(pack, pack.sourceId)) {
      if (fact.venueId.startsWith("venue-uk-")) continue;
      const rows = byVenue.get(fact.venueId) ?? [];
      rows.push({ fact, publisher: pack.source });
      byVenue.set(fact.venueId, rows);
    }
  }
  return {
    has: (venueId: string) => byVenue.has(venueId),
    matches: (row: UkPriceBundleRow) => byVenue.get(row.venueId)?.some(({ fact, publisher }) =>
      row.lane === "listing-site" && row.standing === "listed" && row.publisher === publisher &&
      row.sourceUrl === fact.sourceUrl && row.drinkLabel === fact.drinkLabel && row.category === fact.category &&
      row.priceGbp === fact.priceGbp && row.servingSize === fact.servingSize && row.observedAt === fact.observedAt &&
      row.drinkSubtype === listingBundleDrinkFields(fact, fact.category).drinkSubtype,
    ) ?? false,
  };
}
