import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { enabledCityContainingPoint, listEnabledCities } from "@/lib/cities";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { shippedBeerPrices } from "@/lib/listedBeerPrices.server";
import { mapAreaHref } from "@/lib/mapAreaArrival";
import { loadOpeningIndex, openingVenueRows, type OpeningSearchRow } from "@/lib/mapOpeningSearch.server";
import { mapSearchNameTier, searchMapSearchIndex, type MapSearchIndex } from "@/lib/mapSearchIndex";
import { readMapSearchView } from "@/lib/mapSearchView";
import { getNightAreasForCity } from "@/lib/nightAreas";
import { pintPriceCapFigure } from "@/lib/pintPriceCaps";
import { searchUkNationalPubs } from "@/lib/ukNationalPubSearch.server";
import { ukPlacesNamed } from "@/lib/ukPlaceIndex.server";
import { ukPlaceMapUrl } from "@/lib/ukPlaceSearch";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { formatPrice } from "@/lib/venues";
import type { SlimVenue } from "@/lib/venuesSlim";

const LIMIT = 6;

/** A pub's own page opens several seconds before the map can show the pub, and links to it. */
const pubHref = (id: string) => `/pubs/${encodeURIComponent(id)}`;

// "cheapest pint in london" asks for a price and names no pub. Every other
// drink word is left alone: a pint price is not a wine or cider price.
const PINT_QUESTION_WORDS = new Set(["a", "beer", "beers", "best", "cheap", "cheapest", "for", "in", "london", "of", "pint", "pints", "pub", "pubs", "the"]);

export type OpeningSearchAnswer = {
  results: (OpeningSearchRow & { price?: string })[];
  /** What the rows are, when they are not simply pubs with this name. */
  heading?: string;
};

type Priced = readonly [id: string, priceGbp: number];

let pintPrices: Promise<ReadonlyMap<string, number>> | undefined;

/** The pint each London pin prints, from the pack the build writes for Nearby. */
function readPintPrices(): Promise<ReadonlyMap<string, number>> {
  pintPrices ??= readFile(join(/* turbopackIgnore: true */ process.cwd(), "public", "data", "nearby_london_prices.json"), "utf8")
    .then((text) => new Map((rowsFromSlimPayload(JSON.parse(text)) as SlimVenue[] ?? []).flatMap((row) => {
      const price = comparablePint(row);
      return price === null ? [] : [[row.id, price] as const];
    })));
  pintPrices.catch(() => { pintPrices = undefined; });
  return pintPrices;
}

function cheapestRows(prices: Iterable<Priced>, cap: number | null, index: MapSearchIndex) {
  const venues = new Map(index.venues.map((venue) => [venue.id, venue]));
  return [...prices]
    .filter(([id, price]) => venues.has(id) && (cap === null || price < cap))
    .sort((left, right) => left[1] - right[1] || left[0].localeCompare(right[0]))
    .slice(0, LIMIT)
    .map(([id, price]) => {
      const { name, area } = venues.get(id)!;
      return { name, area, href: pubHref(id), price: formatPrice(price) };
    });
}

/** Towns and areas whose name the query spells or starts, ahead of the pubs. */
function placeRows(query: string): OpeningSearchRow[] {
  const wanted = (names: readonly string[]) => (mapSearchNameTier(names, query) ?? 9) <= 1;
  const rows: OpeningSearchRow[] = getNightAreasForCity("london")
    .filter((area) => wanted([area.name, ...area.aliases]))
    .map((area) => ({ name: area.name, area: "London area", href: mapAreaHref(area) }));
  rows.push(...listEnabledCities().filter((city) => city.id !== "london" && wanted([city.displayName]))
    .map((city) => ({ name: city.displayName, area: "City map", href: cityMapShareUrl(city.id) })));
  if (rows.length === 0) {
    rows.push(...ukPlacesNamed(query)
      .filter((place) => !enabledCityContainingPoint(place.lat, place.lng))
      .slice(0, 2)
      .map((place) => ({ name: place.name, area: "Town map", href: ukPlaceMapUrl(place) })));
  }
  return rows.slice(0, 2);
}

/** The London pub a map link names, with the pint its pin prints. Empty for any other id. */
export async function openingLinkedPub(id: string): Promise<OpeningSearchAnswer> {
  const [index, prices] = await Promise.all([
    loadOpeningIndex(), readPintPrices().catch(() => new Map<string, number>()),
  ]);
  const pub = index.venues.find((venue) => venue.id === id);
  if (!pub) return { results: [] };
  const price = prices.get(id);
  return { results: [{ name: pub.name, area: pub.area, href: pubHref(id), ...(price === undefined ? {} : { price: formatPrice(price) }) }] };
}

/** The first page's search box: a drink, a price, an area, a town or a pub, before the app loads. */
export async function answerOpeningSearch(query: string): Promise<OpeningSearchAnswer> {
  const view = readMapSearchView(query);
  const cap = view.underGbp;
  const under = cap === null ? null : `under ${pintPriceCapFigure(cap)}`;
  if (view.beer) {
    const [prices, index] = await Promise.all([shippedBeerPrices(view.beer.id), loadOpeningIndex()]);
    const results = cheapestRows(prices ?? [], cap, index);
    const { label } = view.beer;
    if (results.length > 0) return { results, heading: under ? `${label} ${under}` : `Cheapest ${label} in London` };
    return { results, heading: under ? `No ${label} ${under} in London yet.` : `No ${label} prices in London yet.` };
  }
  const words = view.text.split(" ").filter(Boolean);
  if ((words.length > 0 || cap !== null) && words.every((word) => PINT_QUESTION_WORDS.has(word))) {
    const [prices, index] = await Promise.all([readPintPrices(), loadOpeningIndex()]);
    const results = cheapestRows(prices, cap, index);
    return { results, heading: results.length ? (under ? `Pints ${under}` : "Cheapest pints in London") : `No pints ${under ?? "priced"} in London yet.` };
  }

  const [index, prices] = await Promise.all([
    loadOpeningIndex(), readPintPrices().catch(() => new Map<string, number>()),
  ]);
  const places = placeRows(query);
  const matches = searchMapSearchIndex(index, query, LIMIT - places.length, { preferPints: true });
  const pubs = openingVenueRows(matches).map(({ id, name, area, qualifier }) => {
    const price = prices.get(id);
    return { name, area, ...(qualifier ? { qualifier } : {}), ...(price === undefined ? {} : { price: formatPrice(price) }), href: pubHref(id) };
  });
  if (pubs.length > 0 || places.length > 0) return { results: [...places, ...pubs] };

  const national = searchUkNationalPubs(query, LIMIT, undefined, true);
  if (national.status !== "ready") throw new Error("opening search: the UK pub index could not be read");
  return {
    results: national.hits.map(({ id, name, address }) => ({ name, area: address, href: pubHref(id) })),
  };
}
