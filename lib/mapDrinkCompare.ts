import type { CoffeePilotListRow } from "@/lib/coffeePilot";
import { formatMoneyPence } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import { listedPourDrinkLabel } from "@/lib/landingNonBeerEligibility";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { mapVenueListSortPrice, onlyEuroPubs, type MapVenueListSortMode, type MapVenueListVenueSignals, type UkBasePubListRow } from "@/lib/mapVenueList";
import { NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

export type DrinkCompareRow = {
  id: string;
  name: string;
  price: number;
  distanceKm: number;
  /** What the price buys, or null when the record does not say. */
  serving: string | null;
  basePub?: UkBasePub;
  cafe?: true;
};

export type DrinkComparePick = DrinkCompareRow & { note: string };

type CompareInput = {
  venues: readonly Venue[];
  baseRows?: readonly UkBasePubListRow[];
  /** The cafes a coffee map prices. */
  cafes?: readonly CoffeePilotListRow[];
  origin: [number, number] | null;
  lensPrices: ReadonlyMap<string, MapLensPrice> | null;
  signals: MapVenueListVenueSignals | null;
  zoneIndex: ZonePintIndex | null;
  maxPence: number | null;
  /** What a pint price is called. "Cheapest pint" when the map names a style its prices do not. */
  pintLabel: string;
};

/** The places whose recorded prices can be compared. An estimate never enters. */
export function drinkCompareRows({ venues, baseRows = [], cafes = [], origin, lensPrices, signals, zoneIndex, maxPence, pintLabel }: CompareInput): DrinkCompareRow[] {
  if (!origin) return [];
  const fits = (priceGbp: number) => maxPence === null || Math.round(priceGbp * 100) <= maxPence;
  const rows: DrinkCompareRow[] = [];
  for (const venue of venues) {
    if (lensPrices === null && !isPublicRankablePub(venue)) continue;
    const priceGbp = mapVenueListSortPrice(venue, lensPrices, signals, zoneIndex, maxPence === null ? NO_PINT_PRICE_CAP : maxPence / 100);
    if (priceGbp === null || !fits(priceGbp)) continue;
    const lens = lensPrices?.get(venue.id);
    rows.push({
      id: venue.id,
      name: venue.name,
      price: priceGbp,
      distanceKm: haversineKm(origin, [venue.longitude, venue.latitude]),
      serving: !lens || lens.category === "beer" ? pintLabel
        : lens.drinkLabel ? listedPourDrinkLabel({ drink: lens.drinkLabel, servingSize: lens.servingSize ?? null }) : null,
    });
  }
  for (const { id, name, priceGbp, drink, lng, lat } of cafes) {
    if (fits(priceGbp)) rows.push({ id, name, price: priceGbp, distanceKm: haversineKm(origin, [lng, lat]), serving: drink, cafe: true });
  }
  if (lensPrices !== null) return rows;
  const held = new Set(rows.map((row) => row.id));
  const euro = maxPence === null && onlyEuroPubs(baseRows, venues.length + cafes.length);
  for (const { pub, name, rankGbp, rankEur } of baseRows) {
    const price = euro ? rankEur : rankGbp;
    if (price == null || !fits(price) || (pub.curatedVenueId && held.has(pub.curatedVenueId))) continue;
    rows.push({ id: pub.id, name, price, distanceKm: haversineKm(origin, [pub.lng, pub.lat]), serving: pintLabel, basePub: pub });
  }
  return rows;
}

const byDistance = (a: DrinkCompareRow, b: DrinkCompareRow) =>
  a.distanceKm - b.distanceKm || a.price - b.price || a.id.localeCompare(b.id);
const byPrice = (a: DrinkCompareRow, b: DrinkCompareRow) =>
  a.price - b.price || a.distanceKm - b.distanceKm || a.id.localeCompare(b.id);

function first(rows: readonly DrinkCompareRow[], order: typeof byDistance): DrinkCompareRow {
  return rows.reduce((best, row) => (order(row, best) < 0 ? row : best));
}

/** The closest pub beside the lowest price, with the chosen order first. */
export function drinkComparePair(rows: readonly DrinkCompareRow[], sort: MapVenueListSortMode): DrinkComparePick[] {
  if (rows.length === 0 || rows.some((row) => row.basePub?.currency !== rows[0]?.basePub?.currency)) return [];
  const closest = first(rows, byDistance);
  const cheapest = first(rows, byPrice);
  if (closest.id === cheapest.id) return [{ ...closest, note: rows.length === 1 ? "Only price here" : "Closest and lowest" }];
  const saved = Math.round(closest.price * 100) - Math.round(cheapest.price * 100);
  // Two pours of different sizes are two prices, and their gap is not a saving.
  const saves = saved > 0 && closest.serving !== null && closest.serving.toLowerCase() === cheapest.serving?.toLowerCase();
  const near = { ...closest, note: "Closest" };
  const low = { ...cheapest, note: saves ? `${formatMoneyPence(saved, cheapest.basePub?.currency)} less` : "Lowest price" };
  return sort === "cheapest" ? [low, near] : [near, low];
}
