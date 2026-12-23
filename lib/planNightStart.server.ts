import "server-only";

import type { Route } from "next";

import { loadShippedVenueRows } from "@/lib/concierge/venues.server";
import { PLAN_MANUAL_ENTRY_HREF } from "@/lib/mapArrivalParams";
import { planPubReturnPath } from "@/lib/planAccountGate";
import { planNightAround } from "@/lib/planAreaPubs";
import { offeredPlanPubs, planVenueOptions, type PlanVenueOption } from "@/lib/planVenueOptions";

let londonPubs: Promise<PlanVenueOption[]> | undefined;

function readLondonPubs(): Promise<PlanVenueOption[]> {
  londonPubs ??= loadShippedVenueRows("london").then((rows) => {
    // A failed read is empty. The next page asks again.
    if (rows.length === 0) londonPubs = undefined;
    return offeredPlanPubs(planVenueOptions(rows));
  });
  return londonPubs;
}

/**
 * The planner, opened on the first of these London pubs that has a listed pint
 * and two more pubs a short walk away. `repeat` starts a fresh night and asks
 * before it replaces a saved draft. Null when none does, so a page never
 * offers a night that the planner cannot suggest.
 */
export async function londonNightHref(idsInOrder: readonly string[]): Promise<Route | null> {
  const pubs = await readLondonPubs();
  const byId = new Map(pubs.map((pub) => [pub.id, pub]));
  for (const id of idsInOrder) {
    const pub = byId.get(id);
    if (!pub?.listedPint || planNightAround(pub, pubs, true).length === 0) continue;
    return planPubReturnPath(`${PLAN_MANUAL_ENTRY_HREF}&via=repeat`, { acceptedVenueId: id, cityId: "london" }) as Route;
  }
  return null;
}
