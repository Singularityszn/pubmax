import { stationDisplayName } from "@/lib/stationSearch";
import { canonicalBorough, slugifyBorough } from "@/lib/boroughs";
import { oldestPintRead } from "@/lib/drinks";
import {
  buildDrinkBrandLanding,
  drinkBrandCandidateForVenue,
  findDrinkBrandLandingBrand,
  listDrinkBrandLandings,
} from "@/lib/drinkBrandLanding";
import type { DrinkBrand } from "@/lib/drinkBrands";
import { publishablePricedRows, type PricedLandingRow } from "@/lib/pricedLanding";
import { nearbyStationPubs, stations, stationSlug } from "@/lib/stationPages";
import type { Venue } from "@/lib/venues";
import { median } from "@/lib/zones";

export type DrinkBrandPlaceKind = "borough" | "station";

/** One beer in one borough, or within 1 km of one station. */
export type DrinkBrandPlaceLanding = {
  kind: DrinkBrandPlaceKind;
  placeSlug: string;
  /** The place as a reader names it: "Camden", "Victoria station". */
  areaName: string;
  /** A borough and a neighbourhood can share a name but rank different pubs. */
  placePhrase: string;
  brandSlug: string;
  brandLabel: string;
  collectedAt: string | null;
  totalPricedVenues: number;
  medianGbp: number | null;
  rows: [PricedLandingRow, ...PricedLandingRow[]];
};

type Place = { kind: DrinkBrandPlaceKind; slug: string; name: string; phrase: string; venues: Venue[] };

function boroughPlaces(venues: readonly Venue[]): Place[] {
  const byslug = new Map<string, Place>();
  for (const venue of venues) {
    const name = canonicalBorough(venue);
    if (!name) continue;
    const slug = slugifyBorough(name);
    const phrase = name === "City of London" ? "in the City of London" : `in the borough of ${name}`;
    const place = byslug.get(slug) ?? { kind: "borough", slug, name, phrase, venues: [] };
    place.venues.push(venue);
    byslug.set(slug, place);
  }
  return [...byslug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

function stationPlace(station: (typeof stations)[number], venues: readonly Venue[]): Place {
  const name = stationDisplayName(station.name);
  return {
    kind: "station",
    slug: stationSlug(station.name),
    name,
    phrase: `within 1 km of ${name}`,
    venues: nearbyStationPubs(station, venues).map(({ venue }) => venue),
  };
}

function placeLanding(place: Place, brand: DrinkBrand): DrinkBrandPlaceLanding | null {
  const candidates = place.venues.flatMap((venue) => {
    const candidate = drinkBrandCandidateForVenue(venue, brand);
    return candidate ? [candidate] : [];
  });
  const published = publishablePricedRows("drink-brand-place", candidates);
  if (!published) return null;
  return {
    kind: place.kind,
    placeSlug: place.slug,
    areaName: place.name,
    placePhrase: place.phrase,
    brandSlug: brand.id,
    brandLabel: brand.label,
    collectedAt: oldestPintRead(published.rows.map((row) => row.observedAt)),
    totalPricedVenues: published.totalPricedVenues,
    medianGbp: median(published.ranked.map((row) => row.priceGbp)),
    rows: published.rows,
  };
}

function places(kind: DrinkBrandPlaceKind, venues: readonly Venue[], slug?: string): Place[] {
  if (kind === "borough") return boroughPlaces(venues).filter((place) => slug === undefined || place.slug === slug);
  return stations
    .filter((station) => slug === undefined || stationSlug(station.name) === slug)
    .map((station) => stationPlace(station, venues));
}

/** One page, or null when the place or beer is unknown or under the floor. The parent beer page must publish too. */
export function buildDrinkBrandPlaceLanding(
  kind: DrinkBrandPlaceKind,
  placeSlug: string,
  brandSlug: string,
  venues: readonly Venue[],
): DrinkBrandPlaceLanding | null {
  const brand = findDrinkBrandLandingBrand(brandSlug);
  const [place] = places(kind, venues, placeSlug);
  if (!brand || !place || !buildDrinkBrandLanding(brand.id, venues)) return null;
  return placeLanding(place, brand);
}

/** Every page that publishes, place by place, for the beers whose London page publishes. */
export function listDrinkBrandPlaceLandings(
  kind: DrinkBrandPlaceKind,
  venues: readonly Venue[],
  placeSlug?: string,
): DrinkBrandPlaceLanding[] {
  const brands = listDrinkBrandLandings(venues).flatMap((landing) => {
    const brand = findDrinkBrandLandingBrand(landing.slug);
    return brand ? [brand] : [];
  });
  return places(kind, venues, placeSlug).flatMap((place) =>
    brands.flatMap((brand) => {
      const landing = placeLanding(place, brand);
      return landing ? [landing] : [];
    }),
  );
}

export function drinkBrandPlaceRoute(landing: Pick<DrinkBrandPlaceLanding, "kind" | "placeSlug" | "brandSlug">): string {
  const root = landing.kind === "borough" ? "borough" : "stations";
  return `/${root}/${encodeURIComponent(landing.placeSlug)}/drink/${encodeURIComponent(landing.brandSlug)}`;
}

export function drinkBrandPlaceTitle(landing: Pick<DrinkBrandPlaceLanding, "kind" | "brandLabel" | "areaName" | "placePhrase">): string {
  const place = landing.kind === "station" ? `near ${landing.areaName}` : landing.placePhrase;
  return `Cheapest ${landing.brandLabel} pints ${place}`;
}
