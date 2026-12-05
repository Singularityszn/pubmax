import { isValidObservationDate } from "@/lib/priceTier";
import { expandFairPintPin } from "@/lib/slimListingPrices.mjs";

/**
 * Every reader of a slim index gets its price through here. A pub with a
 * recorded figure carries no estimate, whatever the figure's age.
 */
export function withoutPricedEstimate(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const row = value as Record<string, unknown>;
  if (typeof row.cheapestPrice !== "number") return value;
  if (row.priceObservedAt !== undefined &&
    (typeof row.priceObservedAt !== "string" || !isValidObservationDate(row.priceObservedAt))) {
    const out = { ...row, cheapestPrice: null };
    delete out.cheapestPint;
    delete out.measure;
    delete out.priceSource;
    delete out.priceObservedAt;
    return out;
  }
  if (row.anchorLabel !== undefined) return value;
  const out = { ...row };
  delete out.estimate;
  return out;
}

export function recordedPintVenueIdsFromSlimPayload(value: unknown): string[] | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const payload = value as { bundlePricesChecked?: unknown; recordedPintVenueIds?: unknown };
  if (payload.bundlePricesChecked !== true) return undefined;
  return Array.isArray(payload.recordedPintVenueIds) && payload.recordedPintVenueIds.every((id) => typeof id === "string")
    ? payload.recordedPintVenueIds : undefined;
}

/** The slim rows a reader may use. */
export function rowsFromSlimPayload(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value.map(withoutPricedEstimate);
  if (typeof value !== "object" || value === null) return null;
  const metadata = value as { rows?: unknown; ft?: unknown; fu?: unknown };
  const rows = metadata.rows;
  if (!Array.isArray(rows)) return null;
  const recordedIds = recordedPintVenueIdsFromSlimPayload(value);
  if (!recordedIds) return rows.map((row) => withoutPricedEstimate(expandFairPintPin(row, metadata)));
  const recorded = new Set(recordedIds);
  return rows.map((item: unknown) => {
    if (typeof item !== "object" || item === null) return item;
    const row = withoutPricedEstimate(expandFairPintPin(item, metadata)) as Record<string, unknown>;
    return row.cheapestPrice === null && row.hasRecordedPrice === undefined
      ? { ...row, hasRecordedPrice: typeof row.id === "string" && recorded.has(row.id) }
      : row;
  });
}
