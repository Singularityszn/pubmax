import type { Metadata } from "next";
import { Suspense } from "react";

import MapLoadingSkeleton from "@/components/map/MapLoadingSkeleton";
import { MapPageParsed } from "@/components/map/MapPagePaintHold";
import CuratedWalkOpening from "@/components/map/route/CuratedWalkOpening";
import PintIndexMapArrival from "@/components/pintindex/PintIndexMapArrival";
import PubMaxingShell from "@/components/PubMaxingShell";
import { curatedCrawls } from "@/lib/curatedCrawls";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { cityMapMetadata, mapSearchParams } from "@/lib/cityShare";
import { WHOLE_MAP_NAME } from "@/lib/mapDisplayName";
import { nationalBrowseCopy } from "@/lib/nationalBrowseCopy";
import { isDrinkShapeArrival } from "@/lib/mapArrival";
import { mapPricesReadLineFor } from "@/lib/mapPricesReadLine.server";
import { readUkPriceTotals } from "@/lib/ukPriceTotals.server";
import { resolveUkPlaceMapArrival } from "@/lib/ukPlaceIndex.server";
import {
  UK_NATIONAL_MAP_HREF,
  hasNationalWalk,
  isUkNationalBrowse,
} from "@/lib/ukNationalBrowse";
import { ukPlaceMapUrl, type UkPlaceMapArrival } from "@/lib/ukPlaceMapArrival";

// The per-request half of `/map`.
//
// `/map` itself is prerendered, so it has one document. A request whose
// document differs - a town arrival, national browse, or a curated band or
// crawl share card - is rewritten HERE by proxy.ts, keeping `/map` in the
// address bar. This is the page `/map` used to be; the split only decides which
// requests pay for a render. lib/mapDocumentTwin.ts owns the key list.
// A "Share this pint" link (`?sel=<id>&card=pint`, lib/pintShare.ts) is one
// of them: its preview is that pub's listed pint.
//
// Reachable directly at /map/arrival too, which is why it is noindex: the
// canonical address of every document below is `/map`.

type MapArrivalPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

type Arrival =
  | { kind: "place"; place: UkPlaceMapArrival }
  | { kind: "walk" }
  | { kind: "browse" }
  | { kind: "map" };

function arrivalFor(params: URLSearchParams): Arrival {
  const place = resolveUkPlaceMapArrival(params);
  if (place) return { kind: "place", place };
  if (hasNationalWalk(params)) return { kind: "walk" };
  if (isUkNationalBrowse(params)) return { kind: "browse" };
  return { kind: "map" };
}

function summary(title: string, description: string, url?: string): Metadata {
  return {
    title, description,
    alternates: { canonical: "/map" },
    robots: { index: false, follow: true },
    openGraph: { title, description, type: "website", ...(url ? { url } : {}) },
    twitter: { card: "summary", title, description },
  };
}

export async function generateMetadata({ searchParams }: MapArrivalPageProps): Promise<Metadata> {
  const params = mapSearchParams(await searchParams);
  const arrival = arrivalFor(params);
  switch (arrival.kind) {
    case "place": {
      const { name } = arrival.place;
      return summary(`${name} pub map`, `Browse pubs mapped in ${name}.`, ukPlaceMapUrl(arrival.place));
    }
    case "walk":
      return summary("Your pub walk", "Open the stops on the map.");
    case "browse": {
      const { title, body } = nationalBrowseCopy(WHOLE_MAP_NAME);
      return summary(title, body, UK_NATIONAL_MAP_HREF);
    }
    case "map":
      return { ...(await cityMapMetadata("map", params)), robots: { index: false, follow: true } };
  }
}

export default async function MapArrivalPage({ searchParams }: MapArrivalPageProps) {
  const params = mapSearchParams(await searchParams);
  const arrival = arrivalFor(params);
  if (arrival.kind !== "map" || isDrinkShapeArrival(`?${params}`)) return MapArrivalShell({ arrival });
  const sharedWalk = curatedCrawls.find((crawl) => crawl.walk && crawl.id === params.get("crawl"));
  if (!sharedWalk?.walk) return MapArrivalShell({ arrival });
  return (
    <>
      <CuratedWalkOpening name={sharedWalk.name} walk={sharedWalk.walk} />
      <Suspense fallback={<MapLoadingSkeleton routeLevel />}>
        <MapArrivalShell arrival={arrival} />
      </Suspense>
    </>
  );
}

async function MapArrivalShell({ arrival }: { arrival: Arrival }) {
  const zonePintIndex = await loadZonePintIndex();
  // The bundled London figures only describe the default map.
  const pricesReadLine = arrival.kind === "map" ? mapPricesReadLineFor("london", zonePintIndex) : null;
  return (
    <>
      <PubMaxingShell
        cityId="london"
        placeArrival={arrival.kind === "place" ? arrival.place : null}
        ukNationalBrowse={arrival.kind === "browse"}
        nationalWalk={arrival.kind === "walk"}
        zonePintIndex={zonePintIndex}
        pricesReadLine={pricesReadLine}
        priceTotals={readUkPriceTotals()}
      />
      {/* Records that a Pint Index arrival reached the map. Renders nothing and
          owns no map state; it only reads its own arrival marker off the URL. */}
      <PintIndexMapArrival />
      <MapPageParsed />
    </>
  );
}
