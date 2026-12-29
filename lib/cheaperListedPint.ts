import { CHEAPER_NEARBY_KM } from "@/lib/cheaperNearbyLimits";
import { cheaperNearbyFor } from "@/lib/cheaperNearbyMatch";
import { recentCheapestPintPrice } from "@/lib/cheapestPintFreshness";
import type { CheapestPintRow } from "@/lib/cheapestPintScope";
import { enabledCityContainingPoint } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { currencyForVenueId } from "@/lib/formatGbp";
import { londonDayKey } from "@/lib/londonHour";
import { readCheapestPintPack } from "@/lib/useCheapestPintPack";
import { isPublicRankablePub } from "@/lib/venueKindFilters";

export type ListedPub = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  priceGbp: number;
};

export function cheaperListedPint(here: ListedPub, rows: readonly CheapestPintRow[], today: string) {
  const recent = recentCheapestPintPrice(today);
  const pubs = rows.flatMap((row) => {
    if (!row.at || !recent(row.on) || !isPublicRankablePub(row) || !Number.isFinite(row.priceGbp) || row.priceGbp <= 0) return [];
    const [latitude, longitude] = row.at;
    return [{ id: row.id, name: row.name, latitude, longitude, priceGbp: row.priceGbp }];
  });
  return cheaperNearbyFor(here, pubs, (pub) => ({ priceGbp: pub.priceGbp, source: "listed pint" }));
}

export async function findCheaperListedPint(here: ListedPub) {
  const currency = currencyForVenueId(here.id);
  const city = isNationalBaseVenueId(here.id)
    ? enabledCityContainingPoint(here.latitude, here.longitude)?.id
    : cityIdFromVenueId(here.id) ?? "london";
  const today = londonDayKey(Date.now());
  if (currency === "GBP" && city) {
    const pack = await readCheapestPintPack(city, "all");
    if (pack?.cityId !== city) return "failed" as const;
    return cheaperListedPint(here, pack.rows, today);
  }

  // Outside the city packs, read only the map cells around this pub.
  const { basePubPintRow, readBasePubsNear } = await import("@/lib/ukBasePubsNear");
  const pubs = await readBasePubsNear(here.latitude, here.longitude, CHEAPER_NEARBY_KM);
  if (!pubs) return "failed" as const;
  const rows = pubs.flatMap((pub) => (pub.curatedVenueId ? [] : basePubPintRow(pub, currency) ?? []));
  return cheaperListedPint(here, rows, today);
}
