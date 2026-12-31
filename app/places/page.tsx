import type { Metadata } from "next";

import { cityLandingRoute, type CityPintLanding } from "@/lib/cityPintLanding";
import { loadCityPages } from "@/lib/cityPintLanding.server";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import { PLACES_PATH, parsePlacesCityParam, type PlacesCityGuide } from "@/lib/places";
import { placesGuide, ukPintAnswer } from "@/lib/ukPintAverage";
import { loadTownPages } from "@/lib/ukTownPints.server";

import PlacesClient from "./PlacesClient";

import "./places.css";

const PAGE_TITLE = "How much is a pint in the UK and Ireland, by city";
const PAGE_DESCRIPTION =
  "Compare the price of a pint across UK and Irish cities and towns. See what the cheapest pint averages in each place, then open its cheapest pubs.";

// /places is the ONE city list, and the page the canonical names. It used to
// ship `noindex` while /choose-city carried the canonical and the sitemap row;
// both moved here in the same commit as the /choose-city 308 (proxy.ts),
// because a 308 from the canonical page to a noindex page takes the city list
// out of the index instead of moving it. Two indexable pages for one list is
// the thing being prevented, and there is now only one.
export const metadata: Metadata = infoPageMetadata(PLACES_PATH, PAGE_TITLE, PAGE_DESCRIPTION);

export const runtime = "nodejs";

export default async function PlacesPage({
  searchParams,
}: {
  searchParams?: Promise<{ city?: string | string[] }>;
}) {
  const params = searchParams ? await searchParams : {};
  const raw = Array.isArray(params.city) ? params.city[0] : params.city;
  const cityId = parsePlacesCityParam(raw);
  if (cityId) return <PlacesClient cityId={cityId} />;
  const [cities, towns] = await Promise.all([
    loadCityPages().then((pages) => [...pages.values()].map(({ city }) => city), () => null),
    loadTownPages().then((pages) => [...pages.values()].map(({ town }) => town), () => null),
  ]);
  return (
    <PlacesClient
      cityId={null}
      cityGuides={guideRows(cities ?? [])}
      townGuides={guideRows(towns ?? [])}
      // An average over half the places would read as the whole country.
      ukPint={cities && towns ? ukPintAnswer([...cities, ...towns]) : []}
    />
  );
}

function guideRows(landings: readonly CityPintLanding[]): PlacesCityGuide[] {
  return landings
    .map((city) => placesGuide(city, cityLandingRoute(city.citySlug)))
    .sort((a, b) => a.name.localeCompare(b.name));
}
