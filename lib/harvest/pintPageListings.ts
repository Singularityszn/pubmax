import { harvestSource, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { isValidObservedAt } from "@/lib/priceUpdateRowShape";
import { isBeerPintBundleRow } from "@/lib/beerPintServing";

export const PINT_PAGES = { sourceId: "pint-prices-com", publisher: "Pint Prices" } as const;

type PagePrice = {
  venueId: string;
  venueName: string;
  sourceUrl: string;
  priceGbp: number;
  category: string;
  drinkLabel: string;
  servingSize?: string;
  observedAt: string;
  readAt: string;
  receiptSha256: string;
  position: number;
  /** An extra menu serving cannot set the price on the map or enter comparisons. */
  additional?: boolean;
};

export type PintPagePack = { sourceId: string; source: string; readAt: string; rows: PagePrice[] };

/** A position in the Pint table is not an explicit size or a publication date. */
export function pintPageListings(pack: PintPagePack) {
  const source = harvestSource(PINT_PAGES.sourceId);
  if (!source?.access.allowed || source.kind !== "price-listing" || source.id !== pack.sourceId ||
      pack.source !== source.label || !Array.isArray(pack.rows) || !isValidObservedAt(pack.readAt, Date.now())) {
    throw new Error("Invalid public Pint Prices pack");
  }
  const pages = new Map<string, string>();
  const positions = new Set<string>();
  return pack.rows.map((row) => {
    const { sourceUrl, venueId, priceGbp, category, servingSize, position } = row;
    const url = openDataSourceUrl(pack.sourceId, sourceUrl);
    const page = JSON.stringify([venueId, row.receiptSha256, row.readAt]);
    const cell = sourceUrl + "|" + position;
    const unmeasuredExtra = servingSize === "Not stated" && (category === "other" || category === "soft-drink");
    const allowedSize = category === "beer"
      ? servingSize === undefined || servingSize === "Pint" || servingSize === "330ml"
      : (category === "other" || category === "alcohol-free" || (category === "soft-drink" && row.additional === true)) &&
        servingSize === "Not stated";
    if (!url.pathname.startsWith("/pub/") || url.href !== sourceUrl ||
        !venueId?.trim() || !row.venueName?.trim() || !row.drinkLabel?.trim() ||
        !isValidObservedAt(row.readAt, Date.parse(pack.readAt)) || !isValidObservedAt(row.observedAt, Date.parse(row.readAt)) ||
        !/^[0-9a-f]{64}$/.test(row.receiptSha256) || !Number.isSafeInteger(position) || position <= 0 ||
        (pages.has(sourceUrl) && pages.get(sourceUrl) !== page) || positions.has(cell) ||
        !allowedSize || (row.additional !== undefined && (row.additional !== true || (category !== "beer" && !unmeasuredExtra))) ||
        !Number.isFinite(priceGbp) || priceGbp <= 0 || Math.round(priceGbp * 100) / 100 !== priceGbp ||
        (priceGbp < 2 && category === "beer" && !isBeerPintBundleRow({
          ...row, standing: "listed", publisher: source.label, lane: "listing-site",
        }))) {
      throw new Error("Invalid public Pint Prices receipt for " + venueId);
    }
    pages.set(sourceUrl, page);
    positions.add(cell);
    return { ...row, dateBasis: "read" as const, priceSource: source.label };
  });
}
