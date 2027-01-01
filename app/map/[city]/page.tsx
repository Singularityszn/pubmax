import CityMapIdentity from "@/components/seo/CityMapIdentity";
import FairPintPrelude from "@/components/map/fairpint/FairPintPrelude";
import { supportsFairPint } from "@/lib/fairPint";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { headers } from "next/headers";

import MapOpeningLayers from "@/components/map/MapOpeningLayers";
import { MapPageParsed } from "@/components/map/MapPagePaintHold";
import PubMaxingShell from "@/components/PubMaxingShell";
import { getCity, parseCityId } from "@/lib/cities";
import { nearestNightAreaForViewport } from "@/lib/nightAreas";
import { cityMapMetadata, mapSearchParams } from "@/lib/cityShare";
import { cityMapOpening, londonMapOpening } from "@/lib/londonMapOpening.server";
import { MAPLIBRE_ENGINE_URL, MAPLIBRE_SHARED_URL } from "@/lib/maplibreWorkerAssets";
import { mapPricesReadLineFor } from "@/lib/mapPricesReadLine.server";
import { readUkPriceTotals } from "@/lib/ukPriceTotals.server";

type CityMapPageProps = {
  params: Promise<{ city: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

const mapWarmVersion = process.env.NEXT_PUBLIC_SW_VERSION?.trim() || "local";

export async function generateMetadata({ params, searchParams }: CityMapPageProps): Promise<Metadata> {
  const { city: raw } = await params;
  const cityId = parseCityId(raw);
  if (!cityId || !getCity(cityId).enabled) return { title: "City map", robots: { index: false, follow: false } };
  return cityMapMetadata(cityId, mapSearchParams(await searchParams));
}

export default async function CityMapPage({ params }: CityMapPageProps) {
  const { city: raw } = await params;
  const cityId = parseCityId(raw);
  if (!cityId || !getCity(cityId).enabled) notFound();
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const fairPintArea = nearestNightAreaForViewport(cityId, getCity(cityId).mapView.center)?.name;
  const { openingLayers, zonePintIndex, boroughBounds } = cityId === "london"
    ? await londonMapOpening()
    : { openingLayers: cityMapOpening(cityId), zonePintIndex: null, boroughBounds: undefined };
  return (
    <>
      <link rel="modulepreload" href={MAPLIBRE_ENGINE_URL} />
      {MAPLIBRE_SHARED_URL ? <link rel="modulepreload" href={MAPLIBRE_SHARED_URL} /> : null}
      {cityId === "london" ? (
        // `async` makes this a React resource: it is fetched from <head> and
        // still runs after a client navigation, where a plain tag never runs.
        <script async src={`/map-first-paint-init.js?v=${encodeURIComponent(mapWarmVersion)}`} />
      ) : null}
      {openingLayers ? <MapOpeningLayers layers={openingLayers} nonce={nonce} cityId={cityId} /> : null}
      <PubMaxingShell
        cityId={cityId}
        fairPintPrelude={supportsFairPint(cityId) && fairPintArea ? <FairPintPrelude area={fairPintArea} nonce={nonce} /> : null}
        zonePintIndex={zonePintIndex}
        boroughBounds={boroughBounds}
        pricesReadLine={mapPricesReadLineFor(cityId, zonePintIndex)}
        priceTotals={readUkPriceTotals()}
      />
      <MapPageParsed />
      <CityMapIdentity cityId={cityId} nonce={nonce} />
    </>
  );
}
