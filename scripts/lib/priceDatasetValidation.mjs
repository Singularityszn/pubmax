import { firstHttp } from "../../lib/httpUrl.mjs";
import { legacyPintPriceObservedAt } from "../../lib/legacyPriceEvidence.mjs";

export function priceDatasetErrors(rows) {
  const errors = [];
  const ids = new Set();
  rows.forEach((row, index) => {
    if (!row || typeof row !== "object") return;
    const id = typeof row.app_price_id === "string" ? row.app_price_id.trim() : "";
    if (id && ids.has(id)) errors.push(`row ${index}: duplicate app_price_id ${id}`);
    if (id) ids.add(id);
    if (row.price_gbp === null) return;
    if (typeof row.price_gbp !== "number" || !Number.isFinite(row.price_gbp) || row.price_gbp <= 0) {
      errors.push(`row ${index}: price_gbp must be positive and finite or null`);
      return;
    }
    if (!firstHttp(row.pub_url)) errors.push(`row ${index}: price has no source URL`);
    if (!legacyPintPriceObservedAt(row)) errors.push(`row ${index}: price has no valid read date`);
  });
  return errors;
}
