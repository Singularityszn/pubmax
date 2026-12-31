import "server-only";

import stored from "@/data/curated-walks/legs.json";
import { legCacheKey, type LngLat } from "@/lib/walkRoute";

const LEGS = new Map(Object.entries(stored.legs as unknown as Record<string, LngLat[]>));

/** The street path of a leg on a crawl we publish, in either direction. Built by scripts/build_curated_walk_legs.ts. */
export function storedWalkLeg(from: LngLat, to: LngLat): LngLat[] | null {
  const forward = LEGS.get(legCacheKey(from, to));
  if (forward) return forward;
  const back = LEGS.get(legCacheKey(to, from));
  return back ? [...back].reverse() : null;
}
