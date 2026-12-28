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

type GuideStart =
  | { nightHref: Route; singlePub: null }
  | { nightHref: null; singlePub: Pick<PlanVenueOption, "id" | "name"> | null };

/** Prefer a walkable night. Otherwise offer one real pub without promising a route. */
export async function londonNightStart(idsInOrder: readonly string[]): Promise<GuideStart> {
  const pubs = await readLondonPubs();
  const byId = new Map(pubs.map((pub) => [pub.id, pub]));
  let singlePub = null;
  for (const id of idsInOrder) {
    const pub = byId.get(id);
    if (!pub?.listedPint) continue;
    singlePub ??= { id, name: pub.name };
    if (planNightAround(pub, pubs, true).length === 0) continue;
    const nightHref = planPubReturnPath(`${PLAN_MANUAL_ENTRY_HREF}&via=repeat`, {
      acceptedVenueId: id, cityId: "london",
    }) as Route;
    return { nightHref, singlePub: null };
  }
  return { nightHref: null, singlePub };
}

export async function londonNightHref(idsInOrder: readonly string[]): Promise<Route | null> {
  return (await londonNightStart(idsInOrder)).nightHref;
}
