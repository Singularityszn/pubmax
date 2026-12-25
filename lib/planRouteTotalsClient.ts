// A generated plan's walk total, and the routed upgrade for a route the map draws.

import type { PlanRouteTotals } from "@/lib/planIntelligence";
import { withRoutedDistances, type RouteLegsSummary } from "@/lib/routeLegs";
import type { WalkLegDistance } from "@/lib/walkRoute";

export function planRouteTotalsLabel(totals: PlanRouteTotals): string {
  // straightLineWalkingKm is the straight line whatever the minutes were
  // measured along, so a street total names its basis without a street km.
  if (totals.distanceBasis === "street") {
    return `${totals.estimatedWalkingMinutes} min walk total along mapped streets`;
  }
  return `${totals.estimatedWalkingMinutes} min walk total · ${totals.straightLineWalkingKm.toFixed(1)} km, straight-line`;
}

export function routedKmByFromIndex(legs: readonly WalkLegDistance[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const leg of legs) {
    if (leg.source === "ors" && leg.distanceKm > 0) out.set(leg.fromIndex, leg.distanceKm);
  }
  return out;
}

export function upgradeRouteSummary(
  straight: RouteLegsSummary,
  legs: readonly WalkLegDistance[],
): RouteLegsSummary {
  const routed = routedKmByFromIndex(legs);
  if (routed.size === 0) return straight;
  return withRoutedDistances(straight, routed);
}
