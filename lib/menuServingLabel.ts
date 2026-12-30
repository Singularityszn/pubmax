import { beerPintServing, effectiveBeerServing, isCiderLabel } from "@/lib/beerPintServing";
import { hasIrishPintSize } from "@/lib/priceRowEligibility.mjs";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import type { ListedPriceInput } from "@/lib/priceTier";

/** The position distinguishes two published amounts without assigning a volume. */
export function columnPriceLabel(position: number): string {
  return `Price ${position} · size not stated`;
}

function unstatedPint(serving: string | null, publisher?: string | null): boolean {
  return serving?.trim().toLowerCase() === "unknown" || (publisher === "Pint Prices" && serving === null);
}

/** The price reader resolves an assumed pint to "pint". The selected menu still has the original measure. */
export function listedPintIsAssumed(listed: ListedPriceInput, menu?: readonly DrinkPriceUpdate[]): boolean {
  if (!listed.drinkLabel || listed.servingSize?.toLowerCase() !== "pint" || !menu?.length) return false;
  let inferred = false;
  for (const row of menu) {
    if (row.category !== "beer" || row.menuOnly || row.priceColumn !== undefined ||
        row.drinkName !== listed.drinkLabel || row.priceGbp !== listed.priceGbp ||
        row.source.url !== listed.sourceUrl || row.observedAt !== listed.observedAt) continue;
    if (row.assumedPint) {
      inferred = true;
      continue;
    }
    // A real measure takes precedence over an unmeasured copy of the same quote.
    if (hasIrishPintSize({ venueId: row.venueKey, servingSize: row.servingSize })) return false;
    if (/^(?:pint|568 ?ml|(?:1\s*)?pt)$/i.test(row.servingSize?.trim() ?? "")) return false;
    if (unstatedPint(row.servingSize ?? null, row.source.label)) inferred = true;
  }
  return inferred;
}

/** Keep the source measure intact when the menu shows an assumed pint. */
export function menuServingLabel(
  category: string, serving: string | null, name: string | null | undefined, publisher: string | null,
  placement: "menu" | "basket" = "menu", assumedPint = false, venueId?: string,
): string | null {
  if (assumedPint && serving?.trim().toLowerCase() === "pint") {
    return placement === "basket" ? "Pint, assumed" : "Pint (assumed)";
  }
  if (publisher === "PinPint" && serving === "Not stated" && name &&
      (category === "beer" || (category === "other" && isCiderLabel(name))) &&
      !/\b(?:half|halves|thirds?)\b|[½⅓⅔]/i.test(name) && beerPintServing("beer", null, name)) {
    return placement === "basket" ? "Pint, assumed" : "Pint (assumed)";
  }
  if (placement === "basket" && serving === "Pint (assumed)") return "Pint, assumed";
  if (hasIrishPintSize({ venueId, servingSize: serving })) return serving;
  const size = effectiveBeerServing(category, serving, name);
  if (placement === "menu" && size === "pint" && unstatedPint(serving, publisher)) {
    return serving === null ? "Pint (assumed)" : "pint (assumed)";
  }
  return size;
}
