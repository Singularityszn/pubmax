import { useEffect, useState } from "react";

import type { CityId } from "@/lib/cities";
import { WALKABLE_RADIUS_KM } from "@/lib/nearMeAnswer";
import { nearestPlace } from "@/lib/nearMeMapFrame";
import type { Venue } from "@/lib/venues";

type Place = { lat: number; lng: number };
export type PubPoint = Pick<Venue, "id" | "latitude" | "longitude">;

/**
 * The UK layer's pubs around a reader whom no city list serves, so that the
 * Near me camera reaches for the pub that the sheet names first. A reader with
 * a listed pub in walking distance costs no read. `read` is false until the
 * answer is in. It shares the sheet's own read of the same place.
 */
export function usePubsAroundReader(place: Place | null, venues: readonly PubPoint[], cityId: CityId | undefined) {
  const nearest = place && nearestPlace(place, venues);
  const thin = Boolean(place && cityId && !(nearest && nearest.km <= WALKABLE_RADIUS_KM));
  const key = thin ? `${cityId}:${place!.lat},${place!.lng}` : "";
  const [answer, setAnswer] = useState<{ key: string; pubs: readonly PubPoint[] }>({ key: "", pubs: [] });
  useEffect(() => {
    if (!key || !place || !cityId) return;
    let current = true;
    void import("@/components/nearme/useUncoveredPubs").then(({ readAround }) => readAround(place, cityId)).then((around) => {
      if (current) setAnswer({ key, pubs: (around?.pubs ?? []).map((pub) => ({ id: pub.id, latitude: pub.lat, longitude: pub.lng })) });
    }, () => { if (current) setAnswer({ key, pubs: [] }); });
    return () => { current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` is the place and the city by value
  }, [key]);
  return { read: !key || answer.key === key, pubs: key && answer.key === key ? answer.pubs : NONE };
}

const NONE: readonly PubPoint[] = [];
