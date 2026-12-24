import CityMapIdentity from "@/components/seo/CityMapIdentity";
import MapEngineBoot from "@/components/map/MapEngineBoot";
import MapOpeningLayers from "@/components/map/MapOpeningLayers";
import { MapPageParsed } from "@/components/map/MapPagePaintHold";
import MapOpeningSearch from "@/components/map/MapOpeningSearch";
import { MapSplitListOpeningHead } from "@/components/map/MapSplitListOpening";
import PintIndexMapArrival from "@/components/pintindex/PintIndexMapArrival";
import PubMaxingShell from "@/components/PubMaxingShell";
import FairPintPrelude from "@/components/map/fairpint/FairPintPrelude";
import { getCity } from "@/lib/cities";
import { nearestNightAreaForViewport } from "@/lib/nightAreas";
import Script from "next/script";
import { londonMapMetadata } from "@/lib/londonMapMetadata";
import { MAPLIBRE_ENGINE_URL, MAPLIBRE_SHARED_URL } from "@/lib/maplibreWorkerAssets";
import { warmPathsForMapHref } from "@/lib/mapWarmup";
import { londonMapOpening } from "@/lib/londonMapOpening.server";
import { mapPricesReadLineFor } from "@/lib/mapPricesReadLine.server";
import { readUkPriceTotals } from "@/lib/buildPack.server";

// /map stays London for back-compat bookmarks. Other cities live at /map/[city].
//
// THIS DOCUMENT IS PRERENDERED (captain decision 2026-08-09, recorded in
// proxy.ts): it drops the per-request CSP nonce so the Vercel CDN can hold it,
// which is worth the whole gap between a warm CDN hit and the cold-start
// lottery every page view used to take. Two rules follow, and both are
// enforced by tests:
//
//   1. Nothing per-request may be read here. `force-static` makes that a build
//      error rather than a silent per-request render, and it is also what stops
//      the root layout's nonce read (`headers()`) from pulling this route back
//      into dynamic rendering.
//   2. Nothing personal may reach this document. One prerendered copy is handed
//      to every stranger, so the viewer's handle, session and saved state are
//      fetched by the client after load, never rendered here.
//
// A `/map` request whose DOCUMENT differs - a town arrival, national browse, a
// curated band or crawl share card - cannot be answered by one prerendered
// copy. proxy.ts rewrites those to app/map/arrival, which renders them per
// request with the nonce intact. lib/mapDocumentTwin.ts owns that split.
export const dynamic = "force-static";
// Every input here (the flag env, the shipped city pack) changes only on
// deploy, so an hour is a quiet ceiling rather than a refresh the page needs:
// it bounds how long a stale copy can outlive a change nobody redeployed for.
export const revalidate = 3600;

export const metadata = londonMapMetadata();
const mapWarmVersion = process.env.NEXT_PUBLIC_SW_VERSION?.trim() || "local";
const openingVenueAssets = warmPathsForMapHref("/map", { includeOverlays: false });

export default async function MapPage() {
  // A build-time read of the same slim index /pint-index rolls up, so the map's
  // zone medians are the published ones, not whatever has loaded so far.
  const { openingLayers, zonePintIndex, boroughBounds } = await londonMapOpening();
  const priceTotals = readUkPriceTotals();
  const summary = mapPricesReadLineFor("london", zonePintIndex);
  const fairPintArea = nearestNightAreaForViewport("london", getCity("london").mapView.center)?.name;
  return (
    <>
      <link rel="modulepreload" href={MAPLIBRE_ENGINE_URL} />
      {MAPLIBRE_SHARED_URL ? <link rel="modulepreload" href={MAPLIBRE_SHARED_URL} /> : null}
      {openingVenueAssets.map((href) => (
        <link
          key={href}
          rel="preload"
          as="fetch"
          href={href}
          crossOrigin="anonymous"
          fetchPriority="low"
        />
      ))}
      {/* This page-only warm starts after hydration, so it cannot block the
          document's first paint. It also checks the first-pins flag when it
          loads, so it can start after a client navigation. */}
      <Script
        src={`/map-first-paint-init.js?v=${encodeURIComponent(mapWarmVersion)}`}
        strategy="afterInteractive"
      />
      <div className="mapOpeningList"><MapSplitListOpeningHead /></div>
      <MapOpeningSearch summary={summary} version={mapWarmVersion} venues={openingLayers.earlyVenues} priceTotals={priceTotals} />
      {/* The prices a cold first visit's first frame will draw, drawn by this
          document so they show before the map engine is ready (lib/mapOpeningPreview.ts). */}
      <MapOpeningLayers layers={openingLayers} />
      {openingLayers.ground && openingLayers.earlyVenues.length > 0 ? (
        <MapEngineBoot ground={openingLayers.ground} core={openingVenueAssets.find((url) => url.includes("venues_slim.core.json"))} />
      ) : null}
      <PubMaxingShell
        cityId="london"
        boroughBounds={boroughBounds}
        fairPintPrelude={fairPintArea ? <FairPintPrelude area={fairPintArea} /> : null}
        zonePintIndex={zonePintIndex}
        pricesReadLine={summary}
        priceTotals={priceTotals}
      />
      {/* Records that a Pint Index arrival reached the map. Renders nothing and
          owns no map state; it only reads its own arrival marker off the URL. */}
      <PintIndexMapArrival />
      <MapPageParsed />
      <CityMapIdentity cityId="london" />
    </>
  );
}
