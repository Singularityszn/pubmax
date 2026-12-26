import "server-only";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { loggedPintsForVenues } from "@/lib/loggedPints.server";
import { nationalPlanPubs } from "@/lib/nationalPlanPub";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { slimBasePub } from "@/lib/venuePintDisplay.server";

/** A write needs all the listings but never depends on the price service. */
export async function readNationalPlanPubs(venueIds: readonly string[], mode: "validate" | "display" = "display") {
  const ids = venueIds.filter(isNationalBaseVenueId);
  const pubs: UkBasePub[] = [];
  let available = true;
  if (ids.length) {
    const rows = await lookupUkBasePubs(ids);
    for (const [id, read] of rows) {
      if (read.status === "unavailable") available = false;
      if (read.status === "ready" && read.pub.id === id) pubs.push(read.pub);
    }
  }
  const logged = mode === "display" && pubs.length
    ? await loggedPintsForVenues(pubs.map(slimBasePub)).catch(() => [])
    : [];
  return { available, pubs: nationalPlanPubs(pubs, logged) };
}
