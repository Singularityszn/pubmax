import "server-only";

// The build half of /drink/guinness-0-0. It reads the national price bundle and
// every mapped pub, which no request may open. scripts/build_guinness_zero.ts
// keeps the small result.

import { huntPriceIsCorroborated } from "@/lib/cheapestHunt";
import { enabledCityContainingPoint, listEnabledCities } from "@/lib/cities";
import {
  guinnessZeroServing,
  isGuinnessZero,
  pricesByServing,
  type GuinnessZeroPub,
} from "@/lib/guinnessZero";
import { isPublicHttpUrl } from "@/lib/harvest/sourcePolicy";
import { londonDayKey } from "@/lib/londonHour";
import { REGIONAL_PRICE_WINDOW_DAYS } from "@/lib/regionalPubPints.server";
import { slimVenueToPin } from "@/lib/slimPins";
import { getUkNationalPubCatalog } from "@/lib/ukNationalPubSearch.server";
import { UK_OSM_PUBS_FILE } from "@/lib/ukOsmPubsFile.mjs";
import { UK_PLACE_INDEX_FILE } from "@/lib/ukPlaceIndexFile.mjs";
import { parseUkPlaceIndex } from "@/lib/ukPlaceSearch";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { groupTownPints } from "@/lib/ukTownPints";
import { readJson, venueIdForOsm, type OsmPub } from "@/lib/ukTownPintsBuild.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { venueDetailAddress } from "@/lib/venueDetailIndex";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { confirmedPubClosure, isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type PrintedProduct = { drinkLabel: string; servingSize: string; printedVolume?: string };
type Place = Omit<GuinnessZeroPub, "locality" | "town" | "prices">;

const PINTCHECKER_FILE = "data/uk_prices/pintchecker.json";

/** Letters only, with the spellings an address and a pub sign differ by made one. */
const squash = (text: string) => text.toLowerCase().replace(/\(.*?\)/g, "").replace(/&/g, " and ").replace(/\bst\b/g, "saint")
  .replace(/\s(?:inn|hotel|ph|pub)\s*$/, "").replace(/[^a-z0-9]/g, "").replace(/^the/, "");

/** The address is this pub's page. Some operators run the pub's name and town into one word, which the shared rule cannot read. */
function isPubsOwnPage(sourceUrl: string, pub: { name: string; placeName: string; address: string | null }): boolean {
  if (huntPriceIsCorroborated({ lane: "uk-bundle", sourceUrl, pub })) return true;
  const name = squash(pub.name);
  return name.length > 3 && new URL(sourceUrl).pathname.split("/").some((part) => squash(part).startsWith(name));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FILE_MONTH = /(?:(?<![a-z\d])(\d{1,2})(?:st|nd|rd|th)?[\s_-]*)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s_-]*(?:20)?([12]\d)(?!\d|[\s_-]*20\d\d)/i;

const FILE_DAY = /(?<!\d)(\d{1,2})[-_. ](0?[1-9]|1[0-2])[-_. ](?:20)?([12]\d)(?!\d)/;
const FILE_ISO_DAY = /(?<!\d)20([12]\d)([-_. ]?)(0[1-9]|1[0-2])\2(0[1-9]|[12]\d|3[01])(?!\d)/;
const FILE_ISO_MONTH = /(?<!\d)20([12]\d)[-_. ](0[1-9]|1[0-2])(?!\d)/;
const FILE_YEAR = /(?<!\d)20([12]\d)(?!\d)/g;

/** The last day the menu file's own name can stand for: its day, else its month, else its year. */
function menuFileLastDay(sourceUrl: string): number | null {
  const file = decodeURIComponent(new URL(sourceUrl).pathname.split("/").at(-1) ?? "").replaceAll("+", " ");
  const [, isoYear, , isoMonth, isoDay] = FILE_ISO_DAY.exec(file) ?? [];
  if (isoYear) return Date.UTC(2000 + Number(isoYear), Number(isoMonth) - 1, Number(isoDay));
  const [, monthDay, month, monthYear] = FILE_MONTH.exec(file) ?? [];
  if (month) {
    const index = MONTHS.indexOf(month.slice(0, 3).toLowerCase());
    return Number(monthDay) ? Date.UTC(2000 + Number(monthYear), index, Number(monthDay)) : Date.UTC(2000 + Number(monthYear), index + 1, 0);
  }
  const [, day, dayMonth, dayYear] = FILE_DAY.exec(file) ?? [];
  if (day) return Date.UTC(2000 + Number(dayYear), Number(dayMonth) - 1, Number(day));
  const [, monthOnlyYear, monthOnly] = FILE_ISO_MONTH.exec(file) ?? [];
  if (monthOnlyYear) return Date.UTC(2000 + Number(monthOnlyYear), Number(monthOnly), 0);
  // An address that ends in a bare number names a record, not a year.
  const year = /[a-z]/i.test(file) ? [...file.matchAll(FILE_YEAR)].at(-1)?.[1] : undefined;
  return year ? Date.UTC(2000 + Number(year), 12, 0) : null;
}

/** The menu was already outside the price window when it was read. */
function isDatedMenu(sourceUrl: string, observedOn: string): boolean {
  const lastDay = menuFileLastDay(sourceUrl);
  return lastDay !== null && Date.parse(observedOn) - lastDay > REGIONAL_PRICE_WINDOW_DAYS * 86_400_000;
}

/** Every open public pub the site can name, by id: the map cities' own list, then the national list. */
async function openPubs(): Promise<Map<string, Place>> {
  const catalog = getUkNationalPubCatalog();
  if (catalog.status !== "ready") throw new Error("guinness zero: the pub list is unavailable");
  const pubs = new Map<string, Place>();
  for (const { id, name, address, lat, lng, closed } of catalog.pubs) {
    if (!closed) pubs.set(id, { id, name, address: address || null, lat, lng });
  }
  for (const index of await Promise.all(listEnabledCities().map(readCityVenueIndex))) {
    if (!index?.size) throw new Error("guinness zero: a city's pub list is unavailable");
    for (const [id, { slimVenue }] of index) {
      const venue = slimVenueToPin(slimVenue);
      if (isPublicRankablePub(venue)) pubs.set(id, { id, name: venue.name, address: null, lat: venue.latitude, lng: venue.longitude });
    }
  }
  return pubs;
}

export async function buildGuinnessZero(): Promise<{ towns: string[]; pubs: GuinnessZeroPub[] }> {
  const [bundle, aliases, open, places, osm, pintchecker] = await Promise.all([
    ukPriceBundleRowsByVenue(), loadVenueAliasResolver({ joined: false }), openPubs(),
    readJson(UK_PLACE_INDEX_FILE), readJson(UK_OSM_PUBS_FILE) as Promise<{ pubs: OsmPub[] }>,
    readJson(PINTCHECKER_FILE) as Promise<{ products: Record<string, PrintedProduct> }>,
  ]);
  if (bundle.status !== "ready" || aliases.status !== "ready") throw new Error("guinness zero: a price read is unavailable");

  // The bundle keeps this source's "Can" and leaves out the volume printed beside it.
  const printed = Object.values(pintchecker.products).filter(({ drinkLabel }) => isGuinnessZero(drinkLabel));
  const printedServing = (row: { sourceUrl: string | null; drinkLabel?: string; servingSize?: string }) => {
    const product = row.sourceUrl?.startsWith("https://pintchecker.co.uk/")
      ? printed.find(({ drinkLabel, servingSize }) => drinkLabel === row.drinkLabel && servingSize === row.servingSize) : undefined;
    return product?.printedVolume ? `${product.printedVolume} ${product.servingSize}` : row.servingSize;
  };

  const records = new Map(osm.pubs.map((pub) => [venueIdForOsm(pub.osmId, false), pub]));
  const found: Omit<GuinnessZeroPub, "town">[] = [];
  for (const id of new Set([...bundle.byVenue.keys()].map((venueId) => aliases.canonical(venueId)))) {
    const pub = open.get(id);
    if (!pub || aliases.retired(id) || isVerifiedClosedVenue(id) || confirmedPubClosure(id)) continue;
    const rows = aliases.storedIds(id).flatMap((stored) => bundle.byVenue.get(stored) ?? [])
      .filter((row) => row.category === "alcohol-free" && row.standing === "listed" && Date.parse(row.observedAt) && isGuinnessZero(row.drinkLabel));
    if (rows.length === 0) continue;
    const address = pub.address ?? ((await venueDetailAddress(id))?.trim() || null);
    const city = enabledCityContainingPoint(pub.lat, pub.lng);
    const prices = pricesByServing(authoritativeBundleRows(rows).flatMap((row) => {
      const serving = guinnessZeroServing({ ...row, servingSize: printedServing(row) });
      const observedOn = londonDayKey(Date.parse(row.observedAt));
      const ownPage = isPublicHttpUrl(row.sourceUrl) &&
        isPubsOwnPage(row.sourceUrl!, { name: pub.name, placeName: city?.displayName ?? "", address });
      return serving && ownPage && !isDatedMenu(row.sourceUrl!, observedOn) ? [{ ...serving, pence: Math.round(row.priceGbp * 100), observedOn }] : [];
    }));
    if (prices.length > 0) found.push({ ...pub, address, locality: records.get(id)?.locality?.trim() || null, prices });
  }

  const towns: string[] = [];
  const townOf = new Map<string, number>();
  const outside: typeof found = [];
  for (const pub of found) {
    // The map answers a point inside a map city as that city.
    const city = enabledCityContainingPoint(pub.lat, pub.lng);
    if (!city) {
      outside.push(pub);
      continue;
    }
    let at = towns.indexOf(city.displayName);
    if (at === -1) at = towns.push(city.displayName) - 1;
    townOf.set(pub.id, at);
  }
  const grouped = groupTownPints(parseUkPlaceIndex(places), osm.pubs, outside.map((pub) => {
    return {
      id: pub.id, name: pub.name, address: pub.address ?? "", lat: pub.lat, lng: pub.lng,
      locality: pub.locality, postcode: records.get(pub.id)?.postcode ?? null,
      priceGbp: 0, drink: null, observedOn: "",
    };
  }));
  for (const { town, pubs } of grouped) {
    const at = towns.push(town.name) - 1;
    for (const { id } of pubs) townOf.set(id, at);
  }
  return { towns, pubs: found.map((pub) => ({ ...pub, town: townOf.get(pub.id) ?? null })) };
}
