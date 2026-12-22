import "server-only";

import { loadShippedVenueRows } from "@/lib/concierge/venues.server";
import { nightAreasByCity } from "@/lib/nightAreas";
import { planAreaPubs, type PlanAreaPricedCounts } from "@/lib/planAreaPubs";
import { offeredPlanPubs, planVenueOptions } from "@/lib/planVenueOptions";

/**
 * Each area's priced pubs, counted with the /plan page from the index the
 * planner reads once a person starts, so the cards carry the same count before
 * that download. A city whose index cannot be read has no counts.
 */
export async function loadPlanAreaPricedCounts(): Promise<PlanAreaPricedCounts> {
  const counts: PlanAreaPricedCounts = {};
  for (const { cityId, areas } of nightAreasByCity()) {
    const rows = await loadShippedVenueRows(cityId);
    if (rows.length === 0) continue;
    for (const [slug, { pricedCount }] of planAreaPubs(offeredPlanPubs(planVenueOptions(rows)), areas)) counts[slug] = pricedCount;
  }
  return counts;
}
