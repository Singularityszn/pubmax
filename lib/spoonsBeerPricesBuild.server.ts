import "server-only";

// The build half of the /spoons-value pint prices. It reads the national price
// bundle, which no request may open whole.

import { listedBeerPintRow } from "@/lib/beerPintServing";
import { isWetherspoonPricePage } from "@/lib/branchPriceSource";
import { comparisonPubs, isComparisonPub } from "@/lib/comparisonPubs.server";
import { isPintServingField } from "@/lib/comparablePint.mjs";
import { haversineKm } from "@/lib/haversine";
import { londonBoroughAt } from "@/lib/londonBasePubs.server";
import { londonDayKey } from "@/lib/londonHour";
import { withoutEarlierMenuCopies } from "@/lib/menuPriceColumns";
import { cheapestDrinkOfNewestReading } from "@/lib/priceObservationDate";
import { SPOONS_BEERS, spoonsBeerFor, type SpoonsPlace, type SpoonsPub } from "@/lib/spoonsBeerPrices";
import { isListedMenuRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader, ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import type { WetherspoonsPub } from "@/lib/wetherspoonsDirectory";
import { loadWetherspoonsDirectoryPubs, wetherspoonsDirectoryMatcher } from "@/lib/wetherspoonsMatch.server";

/** The price page already names a Wetherspoon, so the branch standing here is the same pub. */
const SAME_BRANCH_KM = 0.25;

function branchAt(pubs: readonly WetherspoonsPub[], lat: number, lng: number): WetherspoonsPub | null {
  let best: { pub: WetherspoonsPub; km: number } | null = null;
  for (const pub of pubs) {
    if (pub.latitude === null || pub.longitude === null) continue;
    const km = haversineKm([lng, lat], [pub.longitude, pub.latitude]);
    if (km <= SAME_BRANCH_KM && (!best || km < best.km)) best = { pub, km };
  }
  return best?.pub ?? null;
}

function placeOf(country: string | null, lat: number, lng: number): SpoonsPlace | null {
  if (country === "England") return londonBoroughAt(lat, lng) ? "London" : "Rest of England";
  return country === "Scotland" || country === "Wales" || country === "Northern Ireland" ? country : null;
}

/** One price for each beer: its newest listed reading at a stated pint. */
function statedPints(rows: readonly UkPriceBundleRow[]): SpoonsPub["pints"] {
  const listed = withoutEarlierMenuCopies(rows).filter((row) => row.drinkLabel && isPintServingField(row.servingSize) && listedBeerPintRow(row) && isListedMenuRow(row));
  return Object.fromEntries(SPOONS_BEERS.flatMap(({ id }) => {
    const row = cheapestDrinkOfNewestReading(
      listed.filter(({ drinkLabel }) => spoonsBeerFor(drinkLabel!) === id), () => id, (price) => price,
    );
    return row ? [[id, [Math.round(row.priceGbp * 100), londonDayKey(Date.parse(row.observedAt))]]] : [];
  }));
}

export async function buildSpoonsBeerPrices(): Promise<SpoonsPub[]> {
  const [bundle, reader, directory] = await Promise.all([
    ukPriceBundleRowsByVenue(), ukPriceBundleReader(), loadWetherspoonsDirectoryPubs(),
  ]);
  if (bundle.status !== "ready" || reader.status !== "ready" || directory.length === 0) {
    throw new Error("spoons beer prices: the price bundle or the pub directory could not be read");
  }
  const ids = [...bundle.byVenue].flatMap(([id, rows]) => rows.some(({ sourceUrl }) => isWetherspoonPricePage(sourceUrl)) ? [id] : []);
  const matchByName = wetherspoonsDirectoryMatcher(directory);
  const pubs = new Map<string, SpoonsPub>();
  for (const lookup of await comparisonPubs(ids)) {
    if (lookup.status === "unavailable") throw new Error("spoons beer prices: a pub could not be read");
    if (!isComparisonPub(lookup) || pubs.has(lookup.canonicalId)) continue;
    const { id, name, lat, lng } = lookup.venue;
    const branch = matchByName({ name, lat, lng }) ?? branchAt(directory, lat, lng);
    // A sold pub leaves the directory, and one shut for now sells no pint.
    if (!branch?.statuses.includes("Open")) continue;
    const place = placeOf(branch.country, lat, lng);
    const pints = statedPints(reader.rowsFor(id));
    if (place && Object.keys(pints).length > 0) pubs.set(id, { id, name, town: branch.townCity?.trim() ?? "", place, pints });
  }
  return [...pubs.values()].sort((a, b) => a.id.localeCompare(b.id));
}
