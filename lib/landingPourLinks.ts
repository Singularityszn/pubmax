import type { Route } from "next";

import { cityAwareMapPath } from "@/lib/cityMapHref";
import type { DrinkCategory } from "@/lib/drinks";
import { snapPourBudget, type PourDrinkRow, type PourLaneId } from "@/lib/landingPourData";
import { formatDrinkMaxPounds } from "@/lib/pourBudgetFilter";

// URL handoff helpers for the desktop homepage Morphing Pour
// (components/landing/DesktopPourHero.tsx). Every param emitted here is one the
// reader actually honours: /map decodes through lib/crawlUrl.ts decodeCrawl,
// and /plan through lib/planOccasion.ts parsePlanDescribeFromSearch.

// The `drink=` value /map accepts for each pour lane. Beer carries none: it is
// the lane the map rests in, so its link stays short.
const LANE_DRINK_PARAM: Record<Exclude<PourLaneId, "beer">, DrinkCategory> = {
  wine: "wine",
  cocktail: "cocktail",
  af: "alcohol-free",
  coffee: "coffee",
};

function pourMapParams(laneId: PourLaneId, budgetPence: number): URLSearchParams {
  const params = new URLSearchParams();
  if (laneId === "beer") {
    // `max` is the pint cap, decoded in pounds and clamped to [3, 10], then
    // appliedPintPriceCap keeps exact £3-£8 10p steps and snaps the rest to the
    // nearest of {Any, 7, 6, 5.5, 5} (a tie goes looser, so 8.50 reads as Any).
    // A pour under £3 therefore opens a £3 cap: the tightest /map can express.
    params.set("max", (snapPourBudget(budgetPence) / 100).toFixed(2));
  } else {
    params.set("drink", LANE_DRINK_PARAM[laneId]);
    params.set("drinkMax", formatDrinkMaxPounds(snapPourBudget(budgetPence)));
  }
  return params;
}

/** The hero's "Open the map" link: the drink lane plus, for pints, the budget. */
export function buildPourMapHref(laneId: PourLaneId, budgetPence: number, matchingVenueId?: string): Route {
  const params = pourMapParams(laneId, budgetPence);
  if (laneId !== "beer" && matchingVenueId) params.set("sel", matchingVenueId);
  return cityAwareMapPath("london", params);
}

/**
 * The same lane-and-budget link scoped to one borough tile. `?area=` only
 * takes NightArea slugs (lib/mapAreaArrival.ts), never borough names, so a
 * borough narrows through `q`: matchesVenueQuery checks each venue's
 * primaryBorough and visibleBoroughs. `q` stays live under a drink lens.
 */
export function buildPourBoroughMapHref(
  laneId: PourLaneId,
  budgetPence: number,
  boroughName: string,
): Route {
  const params = pourMapParams(laneId, budgetPence);
  const borough = boroughName.trim();
  if (borough) params.set("q", borough.slice(0, 80));
  return cityAwareMapPath("london", params);
}

/**
 * The crawl tray's "Open Plan" link. When selected rows carry real venue IDs,
 * hand them straight to the map crawl builder (`?mode=build&pubs=...`) so the
 * exact chosen pubs and order are preserved; otherwise open `/plan`.
 */
export function buildPourPlanHref(
  stops: readonly PourDrinkRow[],
  laneId: PourLaneId,
  budgetPence: number,
): Route {
  const venueIds: string[] = [];
  for (const stop of stops) {
    const id = stop.venueId?.trim();
    if (!id || venueIds.includes(id)) continue;
    venueIds.push(id);
  }
  if (venueIds.length === 0) return "/plan";
  const params = new URLSearchParams({ mode: "build", pubs: venueIds.join(",") });
  if (laneId !== "beer") {
    for (const [key, value] of pourMapParams(laneId, budgetPence)) {
      params.set(key, value);
    }
    if (laneId === "coffee") params.set("alt", "coffee");
    if (laneId === "af") params.set("alt", "mocktail");
  }
  return cityAwareMapPath("london", params);
}

export function pourPlanStopsForLaneChange<T>(
  stops: T[],
  currentLane: PourLaneId,
  nextLane: PourLaneId,
): T[] {
  return currentLane === nextLane ? stops : [];
}
