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
 * answer is in. A failed read ends the wait of its own request only: the next
 * press reads again, and so does "Try again" in the sheet, which shares the read.
 */
export function usePubsAroundReader(place: Place | null, venues: readonly PubPoint[], cityId: CityId | undefined, requestToken: number) {
  const nearest = place && nearestPlace(place, venues);
  const thin = Boolean(place && cityId && !(nearest && nearest.km <= WALKABLE_RADIUS_KM));
  const key = thin ? `${cityId}:${place!.lat},${place!.lng}` : "";
  const [answer, setAnswer] = useState<{ key: string; pubs: readonly PubPoint[] }>({ key: "", pubs: NONE });
  const [failed, setFailed] = useState("");
  const request = `${key}:${requestToken}`;
  useEffect(() => {
    if (!key || !place || !cityId) return;
    let current = true;
    let stop = () => {};
    void import("@/components/nearme/useUncoveredPubs").then(({ watchAround }) => {
      if (!current) return;
      stop = watchAround(place, cityId, (around) => {
        if (!around) return setFailed(request);
        const pubs = around.pubs.map((pub) => ({ id: pub.id, latitude: pub.lat, longitude: pub.lng }));
        setAnswer((held) => (held.key === key ? held : { key, pubs }));
      });
    }, () => { if (current) setFailed(request); });
    return () => { current = false; stop(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `request` is the press, with its place and city by value
  }, [request]);
  const answered = answer.key === key;
  return { read: !key || answered || failed === request, pubs: key && answered ? answer.pubs : NONE };
}
