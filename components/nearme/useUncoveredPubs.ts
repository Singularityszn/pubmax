import { useCallback, useEffect, useState } from "react";

import type { CityId } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import { basePubsWithLoggedPints } from "@/lib/loggedPints";
import { WIDENED_RADIUS_KM } from "@/lib/nearMeAnswer";
import { nearMePlace } from "@/lib/nearMePlace";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { readBasePubsNear } from "@/lib/ukBasePubsNear";
import { readCheapestPintPack } from "@/lib/useCheapestPintPack";
import { LONGEST_SHOWN_WALK_KM } from "@/lib/walkMinutes";

import { fetchLoggedPints } from "./fetchLoggedPints";

type Place = { lat: number; lng: number };
type Around = { uncovered: boolean; pubs: readonly UkBasePub[] };

const COVERED: Around = { uncovered: false, pubs: [] };

/** A city's box reaches past its pubs. A reader at its edge can have none of them near. */
async function cityCovers(place: Place, cityId: CityId): Promise<boolean | null> {
  if (nearMePlace(place) === "uncovered") return false;
  const pack = await readCheapestPintPack(cityId, "all");
  return pack && pack.rows.some(({ at }) => at && haversineKm([place.lng, place.lat], [at[1], at[0]]) <= WIDENED_RADIUS_KM);
}

let last: { place: Place; cityId: CityId; around: Promise<Around | null> } | null = null;

/** One read per place. A failed read is dropped, so the next answer tries again. */
function readAround(place: Place, cityId: CityId): Promise<Around | null> {
  if (last?.place.lat !== place.lat || last.place.lng !== place.lng || last.cityId !== cityId) {
    const around = cityCovers(place, cityId).then(async (covered) => {
      if (covered !== false) return covered && COVERED;
      const [pubs, logged] = await Promise.all([readBasePubsNear(place.lat, place.lng, LONGEST_SHOWN_WALK_KM), fetchLoggedPints()]);
      return pubs && { uncovered: true, pubs: basePubsWithLoggedPints(pubs, new Map(logged?.map((pint) => [pint.venueId, pint]))) };
    }).catch(() => null);
    const read = { place, cityId, around };
    last = read;
    void around.then((answer) => { if (!answer && last === read) last = null; });
  }
  return last.around;
}

/**
 * The pubs that the map draws around a reader whom no city list covers. For a
 * reader in a city the answer is empty and costs no read of its own.
 */
export function useUncoveredPubs(near: Place | null, cityId: CityId) {
  const [held, setHeld] = useState<{ place: Place; around: Around } | null>(null);
  const read = useCallback(async (): Promise<Around | null> => {
    if (!near) return COVERED;
    const around = await readAround(near, cityId);
    if (around) setHeld((now) => (now?.place === near && now.around === around ? now : { place: near, around }));
    return around;
  }, [cityId, near]);
  useEffect(() => {
    let current = true;
    if (near) void readAround(near, cityId).then((around) => { if (current && around) setHeld({ place: near, around }); });
    return () => { current = false; };
  }, [cityId, near]);
  return { ...(near && held?.place === near ? held.around : COVERED), read };
}
