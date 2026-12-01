import { BOARD_READ_MAX_ROWS, type BoardReadProposal } from "@/lib/boardRead";
import { validateCommunityPrice } from "@/lib/communityPrice";
import { cleanDrinkMeasureLabel, statedDrinkMeasure } from "@/lib/drinkMeasure";
import { cleanPintDropText } from "@/lib/pintDropShared";

export type MenuPrice = Pick<BoardReadProposal, "name" | "category" | "measure" | "measureLabel" | "pricePence">;
export type MenuCheckReceipt = { id: string; checkedAt: string };

export function menuPricesFrom(venueId: string, value: unknown): MenuPrice[] | null {
  if (!Array.isArray(value) || !value.length || value.length > BOARD_READ_MAX_ROWS) return null;
  const rows: MenuPrice[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object" || !Number.isSafeInteger(row.pricePence)) return null;
    const price = validateCommunityPrice({ venueId, drinkCategory: row.category, priceGbp: row.pricePence / 100 });
    const name = cleanPintDropText(row.name, 80);
    const measure = statedDrinkMeasure(row.measure);
    if (!price.ok || !name || !measure) return null;
    const measureLabel = measure === "other" ? cleanDrinkMeasureLabel(row.measureLabel) : "";
    rows.push({ name, category: price.value.drinkCategory, measure, measureLabel, pricePence: row.pricePence });
  }
  return rows;
}

export function menuCheckedDate(checkedAt: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London",
  }).format(new Date(checkedAt));
}
