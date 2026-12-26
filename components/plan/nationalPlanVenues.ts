import { fetchLoggedPints } from "@/components/nearme/fetchLoggedPints";
import { haversineKm } from "@/lib/haversine";
import { nationalPlanPubs } from "@/lib/nationalPlanPub";
import { fetchUkBasePubById } from "@/lib/ukBasePubById";
import { readBasePubsNear } from "@/lib/ukBasePubsNear";
import { linkedPlanPubId } from "@/lib/venuePlanDoor";

async function resolveStop(id: string, signal?: AbortSignal) {
  const { pub, failure } = await fetchUkBasePubById(id, signal);
  if (failure === "unavailable") throw new Error("Could not load this pub");
  return pub && pub.id === id && linkedPlanPubId(pub) === id ? pub : null;
}

/** A pub selected outside the city lists brings the pubs within a walk of it. */
async function pubsAroundStops(ids: string[], signal?: AbortSignal) {
  const stops = await Promise.all(ids.map((id) => resolveStop(id, signal)));
  const known = new Map(stops.flatMap((pub) => pub ? [[pub.id, pub] as const] : []));
  const anchor = stops.at(-1);
  if (anchor) {
    const radiusKm = 3;
    const nearby = await readBasePubsNear(anchor.lat, anchor.lng, radiusKm);
    for (const pub of nearby ?? []) {
      if (known.has(pub.id) || haversineKm([anchor.lng, anchor.lat], [pub.lng, pub.lat]) > radiusKm) continue;
      known.set(pub.id, pub);
    }
  }
  return [...known.values()];
}

export async function nationalPlanVenues(ids: string[], signal?: AbortSignal) {
  const [pubs, logged] = await Promise.all([pubsAroundStops(ids, signal), fetchLoggedPints()]);
  return [...nationalPlanPubs(pubs, logged ?? []).values()];
}
