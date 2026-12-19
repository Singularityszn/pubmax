import type { Metadata } from "next";

import { appPageTitle, metadataSiteName } from "@/lib/brandNaming";
import { cityLandingRoute } from "@/lib/cityPintLanding";
import { loadCityPages } from "@/lib/cityPintLanding.server";
import { PLACES_PATH, parsePlacesCityParam, type PlacesCityGuide } from "@/lib/places";

import PlacesClient from "./PlacesClient";

import "./places.css";

const PAGE_TITLE = "Places";
const PAGE_DESCRIPTION =
  "Pick the city PUBMAXX opens on. Listed pint prices where we have them, the patches inside each city, and the same choice for the map and Near.";

// /places is the ONE city list, and the page the canonical names. It used to
// ship `noindex` while /choose-city carried the canonical and the sitemap row;
// both moved here in the same commit as the /choose-city 308 (proxy.ts),
// because a 308 from the canonical page to a noindex page takes the city list
// out of the index instead of moving it. Two indexable pages for one list is
// the thing being prevented, and there is now only one.
export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: { canonical: PLACES_PATH },
  openGraph: {
    title: appPageTitle(PAGE_TITLE),
    description: PAGE_DESCRIPTION,
    url: "https://pubmaxxing.com/places",
    siteName: metadataSiteName(),
    type: "website",
    images: [{ url: "/og.png?v=20260715-coral", width: 1200, height: 630, alt: "PUBMAXX nightlife map and planner" }],
  },
};

export const runtime = "nodejs";

export default async function PlacesPage({
  searchParams,
}: {
  searchParams?: Promise<{ city?: string | string[] }>;
}) {
  const params = searchParams ? await searchParams : {};
  const raw = Array.isArray(params.city) ? params.city[0] : params.city;
  const cityId = parsePlacesCityParam(raw);
  return <PlacesClient cityId={cityId} cityGuides={cityId ? [] : await cityGuides()} />;
}

async function cityGuides(): Promise<PlacesCityGuide[]> {
  const pages = await loadCityPages().catch(() => null);
  return [...(pages?.values() ?? [])]
    .map(({ city }) => ({ href: cityLandingRoute(city.citySlug), name: city.areaName, pricedPubs: city.totalPricedVenues }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
