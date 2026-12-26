import "server-only";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { nationalPlanPub } from "@/lib/nationalPlanPub";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";

/** Resolve each cell once. Reads can show partial results. A write must wait for all the listings. */
export async function readNationalPlanPubs(venueIds: readonly string[]) {
  const ids = venueIds.filter(isNationalBaseVenueId);
  const pubs = new Map<string, PlanVenueOption>();
  if (!ids.length) return { available: true, pubs };
  const rows = await lookupUkBasePubs(ids);
  let available = true;
  for (const [id, read] of rows) {
    if (read.status === "unavailable") available = false;
    if (read.status !== "ready" || read.pub.id !== id) continue;
    const pub = nationalPlanPub(read.pub);
    if (pub) pubs.set(id, pub);
  }
  return { available, pubs };
}
