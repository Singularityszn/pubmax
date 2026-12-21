import { useCallback, useEffect, useState } from "react";

import { nearMePlace } from "@/lib/nearMePlace";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { readBasePubsNear } from "@/lib/ukBasePubsNear";
import { LONGEST_SHOWN_WALK_KM } from "@/lib/walkMinutes";

type Place = { lat: number; lng: number };

const NO_PUBS: readonly UkBasePub[] = [];

let last: { place: Place; pubs: Promise<UkBasePub[] | null> } | null = null;

/** One read per place. A failed read is dropped, so the next answer tries again. */
function readPubsAround(place: Place): Promise<UkBasePub[] | null> {
  if (last?.place.lat !== place.lat || last.place.lng !== place.lng) {
    const read = { place, pubs: readBasePubsNear(place.lat, place.lng, LONGEST_SHOWN_WALK_KM).catch(() => null) };
    last = read;
    void read.pubs.then((pubs) => { if (!pubs && last === read) last = null; });
  }
  return last.pubs;
}

/**
 * The pubs that the map draws around a reader outside our cities. No city list
 * holds them. In a city the read does nothing.
 */
export function useUncoveredPubs(near: Place | null) {
  const place = near && nearMePlace(near) === "uncovered" ? near : null;
  const [held, setHeld] = useState<{ place: Place; pubs: readonly UkBasePub[] } | null>(null);
  const read = useCallback((): Promise<readonly UkBasePub[] | null> => {
    if (!place) return Promise.resolve(NO_PUBS);
    return readPubsAround(place).then((pubs) => {
      if (pubs) setHeld((now) => (now?.pubs === pubs ? now : { place, pubs }));
      return pubs;
    });
  }, [place]);
  useEffect(() => {
    if (!place) return;
    let current = true;
    void readPubsAround(place).then((pubs) => { if (current && pubs) setHeld({ place, pubs }); });
    return () => { current = false; };
  }, [place]);
  return { uncovered: place !== null, pubs: place && held?.place === place ? held.pubs : NO_PUBS, read };
}
