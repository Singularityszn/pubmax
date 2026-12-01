import { isDrinkCategory } from "@/lib/drinks";
import { resolveRoundPromotionStatus, type RoundSpendDTO, type RoundSpendItemDTO } from "@/lib/rounds";

export function spendItemsFromRow(value: unknown): RoundSpendItemDTO[] {
  if (!Array.isArray(value)) return [];
  const items: RoundSpendItemDTO[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (
      typeof row.drinkName !== "string" ||
      !isDrinkCategory(row.drinkCategory) ||
      typeof row.pricePence !== "number" ||
      !Number.isInteger(row.pricePence)
    ) {
      continue;
    }
    const source = row.source === "demo" ? "demo" : "round";
    items.push({
      drinkName: row.drinkName,
      drinkCategory: row.drinkCategory,
      pricePence: row.pricePence,
      source,
      ...(row.canShare === true ? { canShare: true } : {}),
      ...(typeof row.sharedServing === "string" ? { sharedServing: row.sharedServing } : {}),
      promotionStatus: resolveRoundPromotionStatus(
        source,
        row.promotionStatus,
      ),
    });
  }
  return items;
}

export function spendFromRow(row: Record<string, unknown>): RoundSpendDTO {
  return {
    id: String(row.id),
    clientRef: String(row.client_ref ?? ""),
    payerHandle: String(row.payer_handle ?? ""),
    recordedByHandle: String(row.recorded_by_handle ?? ""),
    venueId: String(row.venue_id ?? ""),
    venueName: String(row.venue_name ?? ""),
    totalPence: Number(row.total_pence ?? 0),
    ...(row.receipt_photo_key ? { receiptPhotoKey: String(row.receipt_photo_key) } : {}),
    items: spendItemsFromRow(row.items),
    recordedAt: String(row.recorded_at ?? new Date(0).toISOString()),
  };
}
