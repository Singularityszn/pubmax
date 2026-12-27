import { useCallback, useEffect, useMemo, useState } from "react";

import { listedPintEvidence } from "@/lib/cheapestPintScope";
import { recentCheapestPintPrice } from "@/lib/cheapestPintFreshness";
import { londonDayKey } from "@/lib/londonHour";
import type { CityId } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import { basePubPint, basePubsWithLoggedPints, knownBasePints, pintsByBasePub } from "@/lib/loggedPints";
import { rankNearMe, WIDENED_RADIUS_KM, type PricedPoint } from "@/lib/nearMeAnswer";
import { nearMePlace } from "@/lib/nearMePlace";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { VenueSignal } from "@/lib/venueSignal";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { readBasePubsNear } from "@/lib/ukBasePubsNear";
import { readCheapestPintPack } from "@/lib/useCheapestPintPack";
import { LONGEST_SHOWN_WALK_KM } from "@/lib/walkMinutes";

import { fetchLoggedPints } from "./fetchLoggedPints";

type Place = { lat: number; lng: number };
type Around = { uncovered: boolean; pubs: UkBasePub[]; logged: readonly NearPriceTrustItem[] };

const COVERED: Around = { uncovered: false, pubs: [], logged: [] };

/** A city's box reaches past its pubs. A reader at its edge can have none of them near. */
async function cityCovers(place: Place, cityId: CityId): Promise<boolean | null> {
  if (nearMePlace(place) === "uncovered") return false;
  const pack = await readCheapestPintPack(cityId, "all");
  return pack && pack.rows.some(({ at }) => at && haversineKm([place.lng, place.lat], [at[1], at[0]]) <= WIDENED_RADIUS_KM);
}

async function nearbyCells(place: Place): Promise<Around | null> {
  const [pubs, logged] = await Promise.all([readBasePubsNear(place.lat, place.lng, LONGEST_SHOWN_WALK_KM), fetchLoggedPints()]);
  if (!pubs) return null;
  const withinWalk = pubs.filter((pub) => isPublicRankablePub(pub)
    && haversineKm([place.lng, place.lat], [pub.lng, pub.lat]) <= LONGEST_SHOWN_WALK_KM);
  return { uncovered: true, pubs: withinWalk, logged: logged ?? [] };
}

function withLogs(around: Around, known: ReturnType<typeof knownBasePints> = []) {
  const pubs = basePubsWithLoggedPints(around.pubs, pintsByBasePub(around.logged, known));
  return { ...around, pubs };
}

let last: { place: Place; cityId: CityId; around: Promise<Around | null> } | null = null;
const watchers = new Set<(place: Place, cityId: CityId, around: Around | null) => void>();

/** One read per place. A failed read is dropped, so the next answer tries again. */
function readAround(place: Place, cityId: CityId): Promise<Around | null> {
  if (last?.place.lat !== place.lat || last.place.lng !== place.lng || last.cityId !== cityId) {
    const around = cityCovers(place, cityId).then(async (covered) => {
      if (covered !== false) return covered && COVERED;
      return nearbyCells(place);
    }).catch(() => null);
    const read = { place, cityId, around };
    last = read;
    void around.then((answer) => {
      if (!answer && last === read) last = null;
      for (const tell of watchers) tell(place, cityId, answer);
    });
  }
  return last.around;
}

export function basePubPoint(pub: UkBasePub): PricedPoint {
  const pint = basePubPint(pub);
  return {
    id: pub.id, name: pub.name, address: pub.address, lat: pub.lat, lng: pub.lng, borough: pub.address, kind: pub.kind,
    ...(pint ? listedPintEvidence(pint[0] / 100, pint[1]) : { cheapestPrice: null }),
  };
}

export function recentBasePints(pubs: readonly UkBasePub[], day: string | null): PricedPoint[] {
  const recent = recentCheapestPintPrice(day ?? londonDayKey(Date.now()));
  return pubs.filter((pub) => recent(basePubPint(pub)?.[1])).map(basePubPoint);
}

/** The standalone Near page uses the same local cells and logged pints as the map. */
type PointRead = { slim: PricedPoint[]; ranked: PricedPoint[]; unread: boolean };

export async function readLocalPints(place: Place, loadCity: () => Promise<PointRead>): Promise<PointRead> {
  const area = nearMePlace(place);
  const city = area === "uncovered" ? null : await loadCity();
  if (city && (city.unread || area === "outside-map" || rankNearMe(place.lat, place.lng, city.ranked).scope !== "none")) return city;
  const local = await nearbyCells(place).catch(() => null);
  if (!local) return city ?? { slim: [], ranked: [], unread: true };
  const { pubs } = withLogs(local);
  return { slim: [...(city?.slim ?? []), ...pubs.map(basePubPoint)], ranked: recentBasePints(pubs, null), unread: false };
}

/** Reads a place, and hears each later answer for it: a retry in the sheet also reaches the camera. Null is a failed read. */
export function watchAround(place: Place, cityId: CityId, onAnswer: (around: Around | null) => void): () => void {
  let watching = true;
  const tell = (at: Place, city: CityId, around: Around | null) => {
    if (watching && city === cityId && at.lat === place.lat && at.lng === place.lng) onAnswer(around);
  };
  watchers.add(tell);
  void readAround(place, cityId).then((around) => tell(place, cityId, around));
  return () => { watching = false; watchers.delete(tell); };
}

/**
 * The pubs that the map draws around a reader whom no city list covers. For a
 * reader in a city the answer is empty and costs no read of its own.
 */
export function useUncoveredPubs(near: Place | null, cityId: CityId, signals: ReadonlyMap<string, VenueSignal>) {
  const key = JSON.stringify(knownBasePints(signals));
  const known = useMemo(() => JSON.parse(key) as ReturnType<typeof knownBasePints>, [key]);
  const [held, setHeld] = useState<{ place: Place; around: Around } | null>(null);
  const read = useCallback(async (): Promise<Around | null> => {
    if (!near) return COVERED;
    const around = await readAround(near, cityId);
    if (around) setHeld((now) => (now?.place === near && now.around === around ? now : { place: near, around }));
    return around && withLogs(around, known);
  }, [cityId, known, near]);
  useEffect(() => {
    if (near) return watchAround(near, cityId, (around) => { if (around) setHeld({ place: near, around }); });
  }, [cityId, near]);
  const current = near && held?.place === near ? held.around : COVERED;
  return useMemo(() => ({ ...withLogs(current, known), read }), [current, known, read]);
}
