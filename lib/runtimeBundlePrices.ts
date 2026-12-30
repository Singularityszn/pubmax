import { hasIrishPintSize, meetsPublishedPintBand } from "@/lib/priceRowEligibility.mjs";
import { currentIrishMenuRows } from "@/lib/iePriceRow";
import { beerPintServing, effectiveBeerServing } from "@/lib/beerPintServing";
import { bundlePricesForCategory, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

export function runtimePintBundleRows(rows: readonly UkPriceBundleRow[]): UkPriceBundleRow[] {
  return currentIrishMenuRows(rows).flatMap((row) => {
    if (row.category !== "beer" || row.standing !== "listed") return [row];
    if (row.menuOnly || row.priceColumn !== undefined) return [];
    if (!meetsPublishedPintBand(row)) return [];
    if (!row.drinkLabel?.trim() && row.servingSize == null) return [row];
    if (hasIrishPintSize(row)) return beerPintServing(row.category, "pint", row.drinkLabel) ? [row] : [];
    if (!beerPintServing(row.category, row.servingSize, row.drinkLabel)) return [];
    const servingSize = effectiveBeerServing(row.category, row.servingSize ?? null, row.drinkLabel);
    return [{ ...row, servingSize: servingSize ?? undefined }];
  });
}

export function runtimeBundlePricesForCategory(rows: readonly UkPriceBundleRow[], category: string, now?: number) {
  return bundlePricesForCategory(category === "beer" ? runtimePintBundleRows(rows) : rows, category, now);
}
