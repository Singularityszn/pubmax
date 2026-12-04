import { isCurrentNightOutPlace } from "../../lib/nightOutPlaceContract.mjs";

/**
 * A famous row ships only inside its verification window and with a price
 * anchor to show. A row without an anchor stays in the seed, withheld.
 */
export function isCurrentFamousVenue(row, now) {
  return (
    isCurrentNightOutPlace(row, now) &&
    typeof row.anchor === "object" &&
    row.anchor !== null
  );
}

export function canonicalFamousRows(rows, aliases) {
  const canonicalIds = new Set(rows.filter((row) => !aliases[row.id]).map((row) => row.id));
  return rows.flatMap((row) => {
    const canonicalId = aliases[row.id];
    if (!canonicalId) return [row];
    if (canonicalIds.has(canonicalId)) return [];
    canonicalIds.add(canonicalId);
    return [{ ...row, id: canonicalId }];
  });
}
