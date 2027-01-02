import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { LONDON_BOROUGHS } from "@/lib/boroughs";
import { enabledCityContainingPoint, listEnabledCities } from "@/lib/cities";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { CHAIN_ONLY_COPY, NO_HOTEL_MATCHES, nearHotelHref } from "@/lib/hotels";
import { hotelWords } from "@/lib/hotelWords.mjs";
import { hotelsBeside } from "@/lib/hotelSearch.server";
import { listedBeerPrices } from "@/lib/listedBeerPrices.server";
import { mapAreaHref } from "@/lib/mapAreaArrival";
import { loadOpeningIndex, openingVenueRows, type OpeningSearchRow } from "@/lib/mapOpeningSearch.server";
import { matchTier } from "@/lib/mapSearchAreaMatches";
import { mapSearchNamesVenue, mapSearchNameTier, searchMapSearchIndex, type MapSearchIndex } from "@/lib/mapSearchIndex";
import { defaultSearchIndex, mapSearchPints, pintChoiceQuery } from "@/lib/mapSearchPints";
import { inSearchArea, matchesSearchLimit, readMapSearchView, searchLimitLabel, type SearchPriceLimit } from "@/lib/mapSearchView";
import { getNightAreasForCity, type NightArea } from "@/lib/nightAreas";
import { searchUkNationalPubs } from "@/lib/ukNationalPubSearch.server";
import { ukPlacesNamed } from "@/lib/ukPlaceIndex.server";
import { ukPlaceMapUrl } from "@/lib/ukPlaceMapArrival";
import { exactPlaceLeads, UK_PLACE_KIND_RANK } from "@/lib/ukPlaceSearch";
import { stations } from "@/lib/stationPageStations";
import { stationDisplayName, stationLabels, stationQuery, stationSlug } from "@/lib/stationSearch";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { normalizeSearchText } from "@/lib/textSlug";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { formatPrice } from "@/lib/venues";
import type { SlimVenue } from "@/lib/venuesSlim";

const LIMIT = 6;

/** A pub's own page opens several seconds before the map can show the pub, and links to it. */
const pubHref = (id: string) => `/pubs/${encodeURIComponent(id)}`;

// "cheapest pint in london" asks for a price and names no pub. Every other
// drink word is left alone: a pint price is not a wine or cider price.
const PRICE_WORDS = new Set(["beer", "beers", "cheap", "cheapest", "pint", "pints"]);
const FILLER_WORDS = new Set(["a", "best", "for", "in", "london", "of", "pub", "pubs", "the"]);
const PUB_WORDS = new Set(["pub", "pubs"]);
const NEAR_ME = /\b(?:near me|near my hotel|nearby|around here|near here)$/;
const NEAR_WORD = /\s+(?:in|near|around)$/;

export type OpeningSearchAnswer = {
  results: (OpeningSearchRow & { price?: string })[];
  /** What the rows are, when they are not simply pubs with this name. */
  heading?: string;
  /** Omitted for an ordinary list. -1 requires an explicit choice. */
  defaultIndex?: number;
  /** A price read failed, so this answer must not outlive the request. */
  partial?: true;
};

type Priced = readonly [id: string, priceGbp: number];
type PinPint = { priceGbp: number; at: [lng: number, lat: number] };

let pintPrices: Promise<ReadonlyMap<string, PinPint>> | undefined;

/** The pint each London pin prints, from the pack the build writes for Nearby. */
function readPintPrices(): Promise<ReadonlyMap<string, PinPint>> {
  pintPrices ??= readFile(join(/* turbopackIgnore: true */ process.cwd(), "public", "data", "nearby_london_prices.json"), "utf8")
    .then((text) => new Map((rowsFromSlimPayload(JSON.parse(text)) as SlimVenue[] ?? []).flatMap((row) => {
      const priceGbp = comparablePint(row);
      return priceGbp === null ? [] : [[row.id, { priceGbp, at: [row.lng, row.lat] }] as const];
    })));
  pintPrices.catch(() => { pintPrices = undefined; });
  return pintPrices;
}

function cheapestRows(prices: Iterable<Priced>, cap: SearchPriceLimit | null, index: MapSearchIndex) {
  const venues = new Map(index.venues.map((venue) => [venue.id, venue]));
  return [...prices]
    .filter(([id, price]) => venues.has(id) && (cap === null || matchesSearchLimit(price, cap)))
    .sort((left, right) => left[1] - right[1] || left[0].localeCompare(right[0]))
    .slice(0, LIMIT)
    .map(([id, price]) => {
      const { name, area } = venues.get(id)!;
      return { name, area, href: pubHref(id), price: formatPrice(price) };
    });
}

function areaNames(area: NightArea): string[] {
  return [area.name, ...area.aliases].map(normalizeSearchText);
}

/** "guinness soho", "cheapest pint in brixton" and "soho under £5": a drink question about one London area. */
function askedArea(text: string, capped: boolean): { area: NightArea; rest: string } | null {
  const [found] = getNightAreasForCity("london")
    .flatMap((area) => areaNames(area).map((name) => ({ area, name })))
    .filter(({ name }) => text.endsWith(` ${name}`) || (capped && text === name))
    .sort((left, right) => right.name.length - left.name.length);
  return found ? { area: found.area, rest: text.slice(0, -found.name.length).trim().replace(NEAR_WORD, "") } : null;
}

/** "best guinness in london" names a beer. London Pride keeps its first word. */
function askedBeer(question: string, hasAreaOrLimit: boolean) {
  const beer = readMapSearchView(question).beer;
  if (beer) return beer;
  const name = question.split(" ").filter((word) => !FILLER_WORDS.has(word)).join(" ");
  // “The Corona” is a pub name. Only strip its article for a price or an area.
  if (!hasAreaOrLimit && question === `the ${name}`) return null;
  return readMapSearchView(name).beer;
}

function asksForPints(text: string, capped: boolean): boolean {
  const words = text.split(" ").filter(Boolean);
  return (capped || words.some((word) => PRICE_WORDS.has(word)))
    && words.every((word) => PRICE_WORDS.has(word) || FILLER_WORDS.has(word));
}

/** London areas and the other cities with a map, which lead the pubs. */
function cityRows(query: string): OpeningSearchRow[] {
  const wanted = (names: readonly string[]) => (mapSearchNameTier(names, query) ?? 9) <= 1;
  return [
    ...getNightAreasForCity("london").filter((area) => wanted([area.name, ...area.aliases]))
      .map((area) => ({ name: area.name, area: "London area", href: mapAreaHref(area) })),
    ...listEnabledCities().filter((city) => city.id !== "london" && wanted([city.displayName]))
      .map((city) => ({ name: city.displayName, area: "City map", href: cityMapShareUrl(city.id) })),
  ].slice(0, 2);
}

/** A station opens its own page of nearby pints, because a map link cannot aim at one. */
function stationRows(query: string): { exact: OpeningSearchRow[]; partial: OpeningSearchRow[] } {
  const { needle } = stationQuery(query);
  const found = needle.length < 2 ? [] : stations.flatMap((station) => {
    const tier = matchTier(stationLabels(station.name), needle);
    return tier === null || tier > 1 ? [] : [{
      tier, row: { name: stationDisplayName(station.name), area: `Station · Zone ${station.zone}`, href: `/stations/${stationSlug(station.name)}` },
    }];
  });
  const rows = (wanted: number) => found.filter(({ tier }) => tier === wanted).slice(0, 2).map(({ row }) => row);
  const exact = rows(0);
  return { exact, partial: exact.length ? [] : rows(1) };
}

/** London pubs that only the UK list holds, such as three of Soho's Blue Posts. */
async function londonBaseRows(query: string): Promise<OpeningSearchRow[]> {
  const aliases = await loadVenueAliasResolver();
  // Without the joined ids, one pub could show twice.
  if (aliases.status !== "ready") return [];
  return searchUkNationalPubs(query, 500).hits
    .filter(({ id, lat, lng }) => aliases.canonical(id) === id && enabledCityContainingPoint(lat, lng)?.id === "london")
    .map(({ id, name, address }) => ({ name, area: address, href: pubHref(id) }));
}

/** A town named exactly should beat a pub that only contains the name. */
function townRows(query: string): OpeningSearchRow[] {
  return ukPlacesNamed(query)
    .filter((place) => !enabledCityContainingPoint(place.lat, place.lng))
    .sort((left, right) => UK_PLACE_KIND_RANK[left.kind] - UK_PLACE_KIND_RANK[right.kind] || left.context.localeCompare(right.context, "en-GB"))
    .slice(0, 2)
    .map((place) => ({ name: place.name, area: [place.kind === "city" || place.kind === "town" ? "Town" : place.kind === "place" ? "Map" : "Village or suburb", place.context].filter(Boolean).join(" · "), href: ukPlaceMapUrl(place) }));
}

const londonPlace = (text: string) => LONDON_BOROUGHS.some((borough) => normalizeSearchText(borough) === text)
  || ukPlacesNamed(text).some((place) => enabledCityContainingPoint(place.lat, place.lng)?.id === "london");

type HotelRows = { rows: OpeningSearchRow[]; lead: boolean; chainOnly: boolean; inLondonPlace: boolean };
/** Hotels shown above other answers, so "the savoy" still offers The Savoy Tap. */
const HOTELS_ABOVE = 4;
/** "dorchester" asks for the town first, but The Dorchester keeps a place in the list. */
const HOTELS_KEPT = 2;

/** "castle hotel manchester" is the whole name and place of the Castle Hotel, a Manchester pub. */
function namesRow(text: string, { name, area }: OpeningSearchRow): boolean {
  const words = (value: string) => hotelWords(value).filter((word) => word !== "the");
  const typed = words(text);
  const own = words(name);
  const held = new Set([...own, ...words(area)]);
  return own.every((word) => typed.includes(word)) && typed.every((word) => held.has(word));
}

/** "turnberry" is all there is to say of the Turnberry Hotel. */
const namesHotel = (text: string, row: OpeningSearchRow) => namesRow(`${text} hotel`, { ...row, area: "Hotel" });

/** A hotel can lead, but never ahead of a row they typed in full. */
function withHotels(text: string, rows: OpeningSearchRow[], hotels: HotelRows): OpeningSearchRow[] {
  const exact = hotels.chainOnly ? [] : rows.filter((row) => namesRow(text, row));
  if (!hotels.lead) {
    // "Bromley" never makes room for The Bromley in Blackpool.
    const kept = hotels.inLondonPlace ? [] : hotels.rows.filter((row) => namesHotel(text, row)).slice(0, HOTELS_KEPT);
    return [...new Set([...rows.slice(0, LIMIT - kept.length), ...kept, ...hotels.rows])].slice(0, LIMIT);
  }
  const rest = rows.filter((row) => !exact.includes(row));
  const above = rest.length ? hotels.rows.slice(0, HOTELS_ABOVE) : hotels.rows;
  return [...exact, ...above, ...rest].slice(0, LIMIT);
}

function orderSearchRows(text: string, places: OpeningSearchRow[], towns: OpeningSearchRow[], pubs: OpeningSearchRow[]) {
  if (exactPlaceLeads(text, towns, pubs[0]?.name)) return [...towns, ...pubs];
  return [...places, ...pubs, ...towns];
}

/** The London pub a map link names, with the pint its pin prints. Empty for any other id. */
export async function openingLinkedPub(id: string): Promise<OpeningSearchAnswer> {
  const [index, pins] = await Promise.all([loadOpeningIndex(), readPintPrices().catch(() => null)]);
  const pub = index.venues.find((venue) => venue.id === id);
  if (!pub) return { results: [] };
  const pin = pins?.get(id);
  return {
    results: [{ name: pub.name, area: pub.area, href: pubHref(id), ...(pin ? { price: formatPrice(pin.priceGbp) } : {}) }],
    ...(pins ? {} : { partial: true }),
  };
}

/** The first page's search box: a drink, a price, an area, a town or a pub, before the app loads. */
export async function answerOpeningSearch(query: string): Promise<OpeningSearchAnswer> {
  const { text, priceLimit: cap } = readMapSearchView(query);
  // Near me asks for the location itself, so this answer never needs one.
  if (NEAR_ME.test(text)) return { results: [{ name: "Find my pint", area: "Pubs near you, cheapest first", href: "/near" }] };
  const choices = mapSearchPints(query);
  const drinks = choices.drinks.map(({ label }) => ({
    name: label, area: "Compare pint prices", href: `/map?${new URLSearchParams({ q: pintChoiceQuery(query, label) })}`,
  }));
  if (choices.heading) return { results: drinks, heading: choices.heading, defaultIndex: defaultSearchIndex(drinks.length, drinks.length) };
  const near = askedArea(text, cap !== null);
  const question = near?.rest ?? text;
  const beer = askedBeer(question, near !== null || cap !== null);
  if (beer || asksForPints(question, cap !== null)) {
    const [index, pins, listed] = await Promise.all([
      loadOpeningIndex(),
      beer && !near ? null : readPintPrices(),
      beer ? listedBeerPrices(beer.id) : null,
    ]);
    const prices: Priced[] = beer ? [...(listed ?? [])] : [...pins!].map(([id, pin]) => [id, pin.priceGbp]);
    const inArea = near && pins
      ? prices.filter(([id]) => {
        const pin = pins.get(id);
        return pin && inSearchArea(pin.at, near.area);
      })
      : prices;
    const results = cheapestRows(inArea, cap, index);
    const place = near?.area.name ?? "London";
    const what = beer?.label ?? "pints";
    const limit = cap ? ` ${searchLimitLabel(cap)}` : "";
    if (results.length === 0) return { results, heading: `No ${what}${limit || " prices"} in ${place} yet.` };
    return { results, heading: limit ? `${beer?.label ?? "Pints"}${limit} in ${place}` : `Cheapest ${what} in ${place}` };
  }

  const [index, pins] = await Promise.all([loadOpeningIndex(), readPintPrices().catch(() => null)]);
  const partial = pins ? {} : { partial: true as const };
  // "pubs in soho" asks for the area itself.
  const words = question.split(" ");
  const named = near && words.some((word) => PUB_WORDS.has(word)) && words.every((word) => FILLER_WORDS.has(word)) ? near.area.name : query;
  const places = cityRows(named);
  const towns = places.length > 0 ? [] : townRows(query);
  const station = stationRows(query);
  const room = LIMIT - places.length - towns.length - station.exact.length;
  const matches = searchMapSearchIndex(index, named, room, { preferPints: true });
  const pubs: OpeningSearchRow[] = openingVenueRows(matches).map(({ id, name, area, qualifier }) => {
    const pin = pins?.get(id);
    return { name, area, ...(qualifier ? { qualifier } : {}), ...(pin ? { price: formatPrice(pin.priceGbp) } : {}), href: pubHref(id) };
  });
  if (pubs.length > 0 && pubs.length < room) pubs.push(...(await londonBaseRows(named)).slice(0, room - pubs.length));
  const found = [...orderSearchRows(text, places, towns, pubs), ...station.partial];
  // The app's own order: a pub or area with the whole name, then the station.
  const first = matches[0];
  const nameLeads = places.length === 0 && first?.kind === "venue" && mapSearchNamesVenue(first, query);
  const lead = nameLeads || normalizeSearchText(places[0]?.name ?? "") === text ? 1 : 0;
  const matchesHere = [...found.slice(0, lead), ...station.exact, ...found.slice(lead)].slice(0, LIMIT);
  const suggestions = (other: OpeningSearchRow[]) => {
    const results = [...drinks, ...other].slice(0, LIMIT);
    return drinks.length ? { results, defaultIndex: defaultSearchIndex(results.length, drinks.length) } : { results };
  };
  // "lager" is no pub's name, so a pub called The Villager is no answer to it.
  if (isDrinkQuestion(query)) return { ...suggestions(matchesHere), ...partial };
  const stays = drinks.length ? NO_HOTEL_MATCHES : hotelsBeside(query, LIMIT);
  const hotels: HotelRows = {
    rows: stays.hotels.map(({ id, name, area }) => ({ name, area, href: nearHotelHref(id) })),
    // Waterloo is a station before it is a hotel in Newport.
    lead: stays.asked || (stays.named && places.length + towns.length + station.exact.length === 0),
    chainOnly: stays.chainOnly,
    inLondonPlace: places.length + station.exact.length > 0 || londonPlace(text),
  };
  const heading = stays.chainOnly ? { heading: CHAIN_ONLY_COPY } : {};
  if (matchesHere.length > 0) return { ...suggestions(withHotels(text, matchesHere, hotels)), ...heading, ...partial };

  const national = searchUkNationalPubs(query, LIMIT, undefined, true, "map");
  if (national.status !== "ready") {
    if (drinks.length || hotels.rows.length) return { ...suggestions(hotels.rows), partial: true };
    throw new Error("opening search: the UK pub index could not be read");
  }
  // Hotels that only share the words need a choice, so Enter opens none of them.
  const only = hotels.rows.length === 1 && namesHotel(text, hotels.rows[0]!);
  if (!national.hits.length && hotels.rows.length && !hotels.lead && !only) return { ...suggestions(hotels.rows), defaultIndex: -1 };
  const ukPubs = national.hits.map(({ id, name, address }) => ({ name, area: address, href: pubHref(id) }));
  return { ...suggestions(withHotels(text, ukPubs, hotels)), ...heading };
}

function isDrinkQuestion(query: string): boolean {
  const { drink, nameText } = readMapSearchView(query);
  return drink !== null && !nameText;
}
