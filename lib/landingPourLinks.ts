import type { Route } from "next";

import { cityAwareMapPath } from "@/lib/cityMapHref";
import { snapPourBudget, type PourLaneId } from "@/lib/landingPourData";
import { formatDrinkMaxPounds, POUR_FILTERS, usesPintLimit } from "@/lib/pourBudgetFilter";

function pourMapParams(laneId: PourLaneId, budgetPence: number): URLSearchParams {
  const params = new URLSearchParams();
  const { drink, sub, brand } = POUR_FILTERS[laneId];
  // Plain pints are the lane the map rests in, and a brand names its own drink, so those links stay short.
  if (drink !== "beer" || sub) params.set("drink", drink);
  if (sub) params.set("sub", sub);
  if (brand) params.set("brand", brand);
  // `max` is the pint limit. The map reads £10 or more as no limit.
  params.set(usesPintLimit(laneId) ? "max" : "drinkMax", formatDrinkMaxPounds(snapPourBudget(budgetPence)));
  return params;
}

/** The hero's "Open the map" link: the drink lane plus, for pints, the budget. */
export function buildPourMapHref(laneId: PourLaneId, budgetPence: number, matchingVenueId?: string): Route {
  const params = pourMapParams(laneId, budgetPence);
  if (matchingVenueId) params.set("sel", matchingVenueId);
  return cityAwareMapPath("london", params);
}
