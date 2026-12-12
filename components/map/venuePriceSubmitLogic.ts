import { communityReachNote, marksMapProvisionally, paintsMap, type CommunityPrice, type CommunityPriceMapReach } from "@/lib/communityPrice";
import { DEFAULT_DRINK_MEASURE, measureIsPint, NON_PINT_PRICE_REACH_LINE, type DrinkMeasure } from "@/lib/drinkMeasure";
import type { DrinkCategory } from "@/lib/drinks";

/**
 * Which lane asks the measure, and what travels with a submission from it.
 *
 * The beer lane alone, because the pint lane is the only lane a serving changes
 * the meaning of: a £12 cocktail is not a half of anything. Every other
 * category submits exactly as it did before F-2.
 */
export function submittedMeasureFor(
  category: DrinkCategory,
  measure: DrinkMeasure,
): { asksMeasure: boolean; submittedMeasure: DrinkMeasure } {
  const asksMeasure = category === "beer";
  return {
    asksMeasure,
    submittedMeasure: asksMeasure ? measure : DEFAULT_DRINK_MEASURE,
  };
}

/**
 * THE REACH SENTENCE FOLLOWS THE MEASURE.
 *
 * `communityReachNote` describes where a pint price reaches, and for a half no
 * map reach is true at any count: nothing but a pint sets a pint price.
 * Promising the map here would be the D04 defect worded rather than stored.
 */
export function submittedReachNote(
  category: DrinkCategory,
  mapReach: CommunityPriceMapReach,
  measure: DrinkMeasure,
): string {
  return measureIsPint(measure)
    ? communityReachNote(category, mapReach)
    : NON_PINT_PRICE_REACH_LINE;
}

// The receipt's reach, asked of the predicates the map itself obeys.
export function stampReach(stamped: CommunityPrice | null, mapReach: CommunityPriceMapReach, latestPintDropAt: number | null,
  replaceEstimate: boolean): { standing: string; markedProvisionally: boolean } {
  if (!stamped) return { standing: "", markedProvisionally: false };
  if (mapReach === "paint" && paintsMap(stamped, latestPintDropAt, replaceEstimate)) return { standing: "On the map", markedProvisionally: false };
  const markedProvisionally = mapReach !== "page" && marksMapProvisionally(stamped, () => replaceEstimate);
  return { standing: markedProvisionally ? "Marked on the map" : "On this pub’s page", markedProvisionally };
}

