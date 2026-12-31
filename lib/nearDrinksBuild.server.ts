import "server-only";

// The build half of "Find a drink nearby". It reads every pub's own menu, which no request
// may do, and scripts/build_near_drinks.ts keeps one small file for each drink.

import { CITIES, listEnabledCities } from "@/lib/cities";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { IE_BASE_ID_PREFIX } from "@/lib/cityVenueIds";
import type { Drink } from "@/lib/drinks";
import { iePriceBundleReader } from "@/lib/iePriceBundle.server";
import { currentIrishMenuRows } from "@/lib/iePriceRow";
import { localBeerCell } from "@/lib/localBeerCell";
import { londonDayKey } from "@/lib/londonHour";
import { withoutEarlierMenuCopies } from "@/lib/menuPriceColumns";
import { isListedNearDrink, nearDrinkListsFor, nearDrinkSize } from "@/lib/nearDrinkMenu";
import { NEAR_DRINKS, type NearDrinkArea, type NearDrinkId, type NearDrinkPrice, type NearDrinkPubRow } from "@/lib/nearDrinks";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPubPints.server";
import { slimVenueToPin } from "@/lib/slimPins";
import { ukBasePubsInBounds } from "@/lib/ukBaseIndex";
import { isListedMenuRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMenuForInspector } from "@/lib/venueMenu";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

/** One drink's areas, each with its pubs. */
export type NearDrinkFile = Record<string, NearDrinkArea["pubs"]>;

type Pub = { id: string; name: string; lat: number; lng: number };
type Listed = { amount: number; name: string; size: string | null; day: string };

const EVERYWHERE = { south: -90, north: 90, west: -180, east: 180 };
const NAME_MAX = 60;

function shortName(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > NAME_MAX ? `${text.slice(0, NAME_MAX - 1).trimEnd()}…` : text;
}

/** The cheapest first, then each dearer price read on a later day, for when the first one grows too old. */
function withSuccessors(prices: readonly Listed[]): NearDrinkPrice[] {
  const ordered = [...prices].sort((a, b) => a.amount - b.amount || b.day.localeCompare(a.day) || a.name.localeCompare(b.name));
  const kept: NearDrinkPrice[] = [];
  let newest = "";
  for (const { amount, name, size, day } of ordered) {
    if (day <= newest) continue;
    newest = day;
    kept.push([amount, name, size, day]);
  }
  return kept;
}

class Lists {
  readonly files = new Map<NearDrinkId, NearDrinkFile>();

  /** `pin` is the pint the map prints for this pub. The Pint list shows the same figure. */
  add(pub: Pub, menu: readonly Drink[], pin: Listed | null, firstDay: string, today: string): void {
    const byList = new Map<NearDrinkId, Listed[]>();
    const put = (list: NearDrinkId, listed: Listed) => {
      if (listed.day < firstDay || listed.day > today) return;
      byList.set(list, [...(byList.get(list) ?? []), listed]);
    };
    for (const drink of menu) {
      if (!isListedNearDrink(drink)) continue;
      const assumed = drink.provenance.assumedPint === true;
      const listed = {
        amount: Math.round(drink.priceGbp * 100), name: shortName(drink.name),
        size: nearDrinkSize(drink.servingSize, assumed), day: londonDayKey(Date.parse(drink.provenance.observedAt!)),
      };
      for (const list of nearDrinkListsFor(drink, assumed)) put(list, listed);
    }
    if (pin && pin.day >= firstDay && pin.day <= today) {
      byList.set("pint", [pin]);
      for (const list of nearDrinkListsFor({ name: pin.name, category: "beer", servingSize: "pint" })) {
        if (list !== "pint" && !byList.get(list)?.some(({ size }) => size === "Pint")) put(list, pin);
      }
    }
    const cell = localBeerCell(pub);
    for (const [list, listed] of byList) {
      const bySize = Map.groupBy(listed, ({ size }) => size);
      const prices = [...bySize.keys()].sort((a, b) => (a ?? "~").localeCompare(b ?? "~")).flatMap((size) => withSuccessors(bySize.get(size)!));
      const file = this.files.get(list) ?? {};
      this.files.set(list, file);
      const row: NearDrinkPubRow = [pub.id, pub.name, Number(pub.lat.toFixed(5)), Number(pub.lng.toFixed(5)), prices];
      file[cell] = [...(file[cell] ?? []), row];
    }
  }
}

type SlimPint = { cheapestPrice: number | null; cheapestPint?: string; priceObservedAt?: string };

/** The menu line that gave a pin its price. It holds the drink's own name, and its size only where the menu states one. */
function pinnedLine(menu: readonly Drink[], amount: number, day: string): Listed | null {
  const lines = menu.filter((drink) => isListedNearDrink(drink) && drink.category === "beer" && Math.round(drink.priceGbp * 100) === amount
    && londonDayKey(Date.parse(drink.provenance.observedAt!)) === day)
    .map(({ name, servingSize, provenance }) => ({ amount, day, name: shortName(name), size: nearDrinkSize(servingSize, provenance.assumedPint) }));
  return lines.find(({ size }) => size === "Pint") ?? lines.find(({ size }) => size === null) ?? null;
}

function curatedPin(slim: SlimPint, menu: readonly Drink[]): Listed | null {
  if (comparablePint(slim) === null || !slim.priceObservedAt) return null;
  const amount = Math.round(slim.cheapestPrice! * 100);
  const day = slim.priceObservedAt.slice(0, 10);
  // With no menu line the price came from the pint dataset, which holds pints only.
  return pinnedLine(menu, amount, day) ?? { amount, day, name: shortName(slim.cheapestPint || "Pint"), size: "Pint" };
}

function baseMenu(id: string, rows: readonly UkPriceBundleRow[]): Drink[] {
  const listed = withoutEarlierMenuCopies(currentIrishMenuRows(rows.filter(isListedMenuRow)));
  return venueMenuForInspector({ id, prices: [] }, venueDisplayMenuUpdates(listed));
}

export async function buildNearDrinks(now = Date.now()): Promise<ReadonlyMap<NearDrinkId, NearDrinkFile>> {
  const [london, bundle, irish, base] = await Promise.all([
    loadPintPriceLandingVenuesOrThrow(), ukPriceBundleReader(), iePriceBundleReader(), ukBasePubsInBounds(EVERYWHERE),
  ]);
  if (bundle.status !== "ready" || irish.status !== "ready") throw new Error("near drinks: a price read is unavailable");
  const today = londonDayKey(now);
  const firstDay = regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS);
  const lists = new Lists();
  const londonById = new Map(london.map((venue) => [venue.id, venue]));
  for (const city of listEnabledCities()) {
    const index = await readCityVenueIndex(city);
    if (!index?.size) throw new Error(`near drinks: the ${city.id} pub index is unavailable`);
    for (const { slimVenue } of index.values()) {
      const venue = (city.id === CITIES.london.id ? londonById.get(slimVenue.id) : undefined) ?? slimVenueToPin(slimVenue);
      if (!isPublicRankablePub(venue)) continue;
      const updates = await curatedVenuePriceUpdatesFor(venue);
      if (!updates) throw new Error("near drinks: a menu read is unavailable");
      const menu = venueMenuForInspector(venue, updates.drink);
      lists.add({ id: venue.id, name: venue.name, lat: venue.latitude, lng: venue.longitude }, menu, curatedPin(slimVenue, menu), firstDay, today);
    }
  }
  for (const pub of base) {
    // A curated pub is already in its city's list under its own id.
    if (pub.curatedVenueId || pub.unnamed || !isPublicRankablePub({ id: pub.id, name: pub.name, kind: pub.kind })) continue;
    const rows = (pub.id.startsWith(IE_BASE_ID_PREFIX) ? irish : bundle).rowsFor(pub.id);
    if (rows.length === 0) continue;
    const menu = baseMenu(pub.id, rows);
    lists.add(pub, menu, pub.listedPint ? pinnedLine(menu, pub.listedPint[0], pub.listedPint[1]) : null, firstDay, today);
  }
  return new Map(NEAR_DRINKS.map(({ id }) => {
    const file = lists.files.get(id) ?? {};
    const cells = Object.keys(file).sort();
    return [id, Object.fromEntries(cells.map((cell) => [cell, [...file[cell]!].sort((a, b) => a[0].localeCompare(b[0]))]))];
  }));
}
