import { haversineKm } from "@/lib/haversine";
import { nationalPlanPub } from "@/lib/nationalPlanPub";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { fetchUkBasePubById } from "@/lib/ukBasePubById";
import { readBasePubsNear } from "@/lib/ukBasePubsNear";

async function resolveStop(id: string) {
  const { pub, failure } = await fetchUkBasePubById(id);
  if (failure === "unavailable") throw new Error("Could not load this pub");
  return pub && pub.id === id ? nationalPlanPub(pub) : null;
}

/** A pub selected outside the city lists brings the pubs within a walk of it. */
export async function nationalPlanVenues(ids: string[]): Promise<PlanVenueOption[]> {
  const stops = await Promise.all(ids.map(resolveStop));
  const known = new Map(stops.flatMap((pub) => pub ? [[pub.id, pub] as const] : []));
  const anchor = stops.at(-1);
  if (anchor?.lat !== undefined && anchor.lng !== undefined) {
    const radiusKm = 3;
    const nearby = await readBasePubsNear(anchor.lat, anchor.lng, radiusKm);
    for (const pub of nearby ?? []) {
      if (known.has(pub.id) || haversineKm([anchor.lng, anchor.lat], [pub.lng, pub.lat]) > radiusKm) continue;
      const option = nationalPlanPub(pub);
      if (option) known.set(option.id, option);
    }
  }
  return [...known.values()];
}
