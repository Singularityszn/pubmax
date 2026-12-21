import { useEffect, useState } from "react";

import type { CityId } from "@/lib/cities";
import { WALKABLE_RADIUS_KM } from "@/lib/nearMeAnswer";
import { nearestPlace } from "@/lib/nearMeMapFrame";
import type { Venue } from "@/lib/venues";

type Place = { lat: number; lng: number };
export type PubPoint = Pick<Venue, "id" | "latitude" | "longitude">;
const NONE: readonly PubPoint[] = [];

/**
 * The UK layer's pubs around a reader whom no city list serves, so that the
 * Near me camera reaches for the pub that the sheet names first. A reader with
 * a listed pub in walking distance costs no read. `read` is false until the
 * answer is in. A failed read ends the wait of its own press only: each press
 * gives a new `place` and reads again, and so does "Try again" in the sheet, which shares the read.
 */
export function usePubsAroundReader(place: Place | null, venues: readonly PubPoint[], cityId: CityId | undefined) {
  const nearest = place && nearestPlace(place, venues);
  const thin = Boolean(place && cityId && !(nearest && nearest.km <= WALKABLE_RADIUS_KM));
  const key = thin ? `${cityId}:${place!.lat},${place!.lng}` : "";
  const [answer, setAnswer] = useState<{ key: string; pubs: readonly PubPoint[] }>({ key: "", pubs: NONE });
  const [failed, setFailed] = useState<Place | null>(null);
  useEffect(() => {
    if (!key || !place || !cityId) return;
    let current = true;
    let stop = () => {};
    void import("@/components/nearme/useUncoveredPubs").then(({ watchAround }) => {
      if (!current) return;
      stop = watchAround(place, cityId, (around) => {
        if (!around) return setFailed(place);
        const pubs = around.pubs.map((pub) => ({ id: pub.id, latitude: pub.lat, longitude: pub.lng }));
        setAnswer((held) => (held.key === key ? held : { key, pubs }));
      });
    }, () => { if (current) setFailed(place); });
    return () => { current = false; stop(); };
  }, [key, place, cityId]);
  const answered = answer.key === key;
  return { read: !key || answered || failed === place, pubs: key && answered ? answer.pubs : NONE };
}
