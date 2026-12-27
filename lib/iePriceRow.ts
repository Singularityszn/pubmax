import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

export function iePriceRow(value: unknown): UkPriceBundleRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const price = typeof row.priceEur === "number" ? row.priceEur : row.priceGbp;
  if (typeof row.venueId !== "string" || typeof price !== "number" || !Number.isFinite(price) ||
      typeof row.category !== "string" || typeof row.observedAt !== "string" || typeof row.sourceUrl !== "string") return null;
  // The shared legacy beer reader assumes a pint for "unknown". An Irish menu
  // can give both a bottle and a pint of the same beer at different prices.
  const size = typeof row.servingSize === "string" ? row.servingSize.trim() : "";
  const servingSize = row.category === "beer" && (!size || size.toLowerCase() === "unknown") ? "Size not stated" : size;
  return {
    venueId: row.venueId,
    name: typeof row.name === "string" ? row.name : null,
    category: row.category,
    priceGbp: price,
    lane: "site-harvest",
    standing: "listed",
    sourceUrl: row.sourceUrl,
    publisher: typeof row.host === "string" ? row.host : null,
    observedAt: row.observedAt,
    basis: null,
    sampleSize: null,
    ...(typeof row.drinkLabel === "string" ? { drinkLabel: row.drinkLabel } : {}),
    ...(servingSize ? { servingSize } : {}),
  };
}
