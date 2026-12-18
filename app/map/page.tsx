import "@/components/map/mapEarlyBoot.css";
import MapOpeningLayers from "@/components/map/MapOpeningLayers";
import { MapPageParsed } from "@/components/map/MapPagePaintHold";
import MapOpeningSearch from "@/components/map/MapOpeningSearch";
import PintIndexMapArrival from "@/components/pintindex/PintIndexMapArrival";
import PubMaxingShell from "@/components/PubMaxingShell";
import FairPintPrelude from "@/components/map/fairpint/FairPintPrelude";
import { getCity } from "@/lib/cities";
import { NUMERIC_SHIELD_FILTER_LAYERS } from "@/lib/mapBasemapTaste";
import { CLUSTER_BOOT_SPEC } from "@/lib/mapClusterSource";
import { MAP_LABEL_FONT, MAP_STYLES } from "@/lib/mapBasemapStyles";
import { MAP_OPENING_PREVIEW_CAMERA } from "@/lib/mapOpeningPreview";
import { PHONE_OPENING_PADDING } from "@/lib/phoneOpeningFrame";
import { OSM_ATTRIBUTION } from "@/components/map/canvas/tokens";
import { MAX_MAP_PIXEL_RATIO } from "@/components/map/canvas/webgl";
import {
  MAPLIBRE_ESM_URL,
  MAPLIBRE_SHARED_URL,
  MAPLIBRE_WORKER_URL,
} from "@/lib/maplibreWorkerAssets";
import { nearestNightAreaForViewport } from "@/lib/nightAreas";
import Script from "next/script";
import { londonMapMetadata } from "@/lib/londonMapMetadata";
import { warmPathsForMapHref } from "@/lib/mapWarmup";
import { loadMapOpeningLayers } from "@/lib/mapOpeningPreview.server";
import { mapPricesReadLineFor } from "@/lib/mapPricesReadLine.server";
import { loadMapBoroughBounds, loadZonePintIndex } from "@/lib/zonePintIndex.server";
import priceBandThresholds from "@/public/data/price_bands/thresholds.json";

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
const earlyBootUrl = `/map-early-boot.js?v=${encodeURIComponent(mapWarmVersion)}`;
const londonThresholds = priceBandThresholds.cities.london;

export default async function MapPage() {
  // A build-time read of the same slim index /pint-index rolls up, so the map's
  // zone medians are the published ones, not whatever has loaded so far.
  const [zonePintIndex, boroughBounds] = await Promise.all([loadZonePintIndex(), loadMapBoroughBounds()]);
  const summary = mapPricesReadLineFor("london", zonePintIndex);
  const openingLayers = await loadMapOpeningLayers();
  const fairPintArea = nearestNightAreaForViewport("london", getCity("london").mapView.center)?.name;
  const coreVenueHref =
    openingVenueAssets.find((href) => href.includes("venues_slim.core.json")) ??
    `/data/venues_slim.core.json?v=${encodeURIComponent(mapWarmVersion)}`;

  return (
    <>
      <link rel="modulepreload" href={earlyBootUrl} />
      <link rel="modulepreload" href={MAPLIBRE_ESM_URL} />
      <link rel="modulepreload" href={MAPLIBRE_WORKER_URL} />
      <link rel="modulepreload" href={MAPLIBRE_SHARED_URL} />
      {openingVenueAssets.map((href) => (
        <link
          key={href}
          rel="preload"
          as="fetch"
          href={href}
          crossOrigin="anonymous"
          fetchPriority={href.includes("venues_slim.core.json") ? "high" : "low"}
        />
      ))}
      <div
        id="pubmax-early-map-host"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: "" }}
        data-maplibre-url={MAPLIBRE_ESM_URL}
        data-worker-url={MAPLIBRE_WORKER_URL}
        data-core-url={coreVenueHref}
        data-cheap-max={String(londonThresholds.cheapMaxGbp)}
        data-avg-max={String(londonThresholds.averageMaxGbp)}
        data-light-style={MAP_STYLES.light}
        data-dark-style={MAP_STYLES.dark}
        data-ground-light={openingLayers.ground?.light}
        data-ground-dark={openingLayers.ground?.dark}
        data-ground-rect={openingLayers.ground ? JSON.stringify(openingLayers.ground.rect) : undefined}
        data-cluster-spec={JSON.stringify(CLUSTER_BOOT_SPEC)}
        data-cluster-font={MAP_LABEL_FONT}
        data-camera={JSON.stringify(MAP_OPENING_PREVIEW_CAMERA)}
        data-phone-padding={JSON.stringify(PHONE_OPENING_PADDING)}
        data-osm-attribution={OSM_ATTRIBUTION}
        data-shield-layers={JSON.stringify(NUMERIC_SHIELD_FILTER_LAYERS)}
        data-max-pixel-ratio={String(MAX_MAP_PIXEL_RATIO)}
      />
      <script type="module" async src={earlyBootUrl} fetchPriority="high" />
      {/* This page-only warm starts after hydration, so it cannot block the
          document's first paint. It also checks the first-pins flag when it
          loads, so it can start after a client navigation. */}
      <Script
        src={`/map-first-paint-init.js?v=${encodeURIComponent(mapWarmVersion)}`}
        strategy="afterInteractive"
      />
      <MapOpeningSearch summary={summary} version={mapWarmVersion} venues={openingLayers.earlyVenues} />
      {/* The prices a cold first visit's first frame will draw, drawn by this
          document so they show before the map engine is ready (lib/mapOpeningPreview.ts). */}
      <MapOpeningLayers layers={openingLayers} />
      <PubMaxingShell
        cityId="london"
        boroughBounds={boroughBounds}
        fairPintPrelude={fairPintArea ? <FairPintPrelude area={fairPintArea} /> : null}
        zonePintIndex={zonePintIndex}
        pricesReadLine={summary}
      />
      {/* Records that a Pint Index arrival reached the map. Renders nothing and
          owns no map state; it only reads its own arrival marker off the URL. */}
      <PintIndexMapArrival />
      <MapPageParsed />
    </>
  );
}
