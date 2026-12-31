import type { Metadata } from "next";
import { Suspense } from "react";

import MapLoadingSkeleton from "@/components/map/MapLoadingSkeleton";
import { MapPageParsed } from "@/components/map/MapPagePaintHold";
import CuratedWalkOpening from "@/components/map/route/CuratedWalkOpening";
import PintIndexMapArrival from "@/components/pintindex/PintIndexMapArrival";
import PubMaxingShell from "@/components/PubMaxingShell";
import { curatedCrawls } from "@/lib/curatedCrawls";
import { loadZonePintIndex } from "@/lib/zonePintIndex.server";
import { firstSearchParam, stopCountFromPubsParam } from "@/lib/cityShare";
import { WHOLE_MAP_NAME } from "@/lib/mapDisplayName";
import { nationalBrowseCopy } from "@/lib/nationalBrowseCopy";
import { londonMapMetadata } from "@/lib/londonMapMetadata";
import { isDrinkShapeArrival } from "@/lib/mapArrival";
import { mapPricesReadLineFor } from "@/lib/mapPricesReadLine.server";
import { readUkPriceTotals } from "@/lib/ukPriceTotals.server";
import { pintShareCardVenue, pintShareMetadata } from "@/lib/pintShare";
import { resolveUkPlaceMapArrival } from "@/lib/ukPlaceIndex.server";
import {
  UK_NATIONAL_MAP_HREF,
  hasNationalWalk,
  isUkNationalBrowse,
} from "@/lib/ukNationalBrowse";
import { ukPlaceMapUrl } from "@/lib/ukPlaceSearch";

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

function placeArrivalFor(
  sp: Record<string, string | string[] | undefined> | undefined,
) {
  return resolveUkPlaceMapArrival(
    new URLSearchParams({
      place: firstSearchParam(sp?.place) ?? "",
      lat: firstSearchParam(sp?.lat) ?? "",
      lng: firstSearchParam(sp?.lng) ?? "",
    }),
  );
}

function arrivalParams(
  sp: Record<string, string | string[] | undefined> | undefined,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(sp ?? {})) {
    const first = firstSearchParam(value);
    if (first !== undefined) params.set(key, first);
  }
  return params;
}

export async function generateMetadata({
  searchParams,
}: MapArrivalPageProps): Promise<Metadata> {
  const sp = searchParams ? await searchParams : undefined;
  const placeArrival = placeArrivalFor(sp);
  const params = arrivalParams(sp);
  if (!placeArrival && hasNationalWalk(params)) {
    const title = "Your pub walk";
    const description = "Open the stops in order on the UK and Ireland pub map.";
    return {
      title, description, alternates: { canonical: "/map" }, robots: { index: false, follow: true },
      openGraph: { title, description, type: "website" },
      twitter: { card: "summary", title, description },
    };
  }
  if (!placeArrival && isUkNationalBrowse(params)) {
    const { title, body: description } = nationalBrowseCopy(WHOLE_MAP_NAME);
    return {
      title,
      description,
      alternates: { canonical: "/map" },
      robots: { index: false, follow: true },
      openGraph: {
        title,
        description,
        type: "website",
        url: UK_NATIONAL_MAP_HREF,
      },
      twitter: {
        card: "summary",
        title,
        description,
      },
    };
  }
  if (placeArrival) {
    const title = `${placeArrival.name} pub map`;
    const description = `Browse pubs mapped in ${placeArrival.name}.`;
    const url = ukPlaceMapUrl(placeArrival);
    return {
      title,
      description,
      // One place per query string is an unbounded URL space with no page of
      // its own to rank, so the crawlable address stays /map.
      alternates: { canonical: "/map" },
      robots: { index: false, follow: true },
      openGraph: {
        title,
        description,
        type: "website",
        url,
      },
      twitter: {
        card: "summary",
        title,
        description,
      },
    };
  }
  // A "Share this pint" link: the pub's own card, which the card route reads.
  const pintVenue = pintShareCardVenue(
    firstSearchParam(sp?.card),
    firstSearchParam(sp?.sel),
  );
  if (pintVenue) {
    return {
      ...pintShareMetadata(pintVenue),
      alternates: { canonical: "/map" },
      robots: { index: false, follow: true },
    };
  }
  const band = firstSearchParam(sp?.band);
  const crawl = firstSearchParam(sp?.crawl);
  const stopCount = stopCountFromPubsParam(firstSearchParam(sp?.pubs));
  return {
    ...londonMapMetadata({ band, crawl, stopCount }),
    alternates: { canonical: "/map" },
    robots: { index: false, follow: true },
  };
}

export default async function MapArrivalPage({
  searchParams,
}: MapArrivalPageProps) {
  const sp = searchParams ? await searchParams : undefined;
  const placeArrival = placeArrivalFor(sp);
  const params = arrivalParams(sp);
  const ukNationalBrowse = !placeArrival && isUkNationalBrowse(params);
  const nationalWalk = !placeArrival && hasNationalWalk(params);
  const sharedWalk = nationalWalk || placeArrival || ukNationalBrowse || isDrinkShapeArrival(`?${params}`)
    ? undefined
    : curatedCrawls.find((crawl) => crawl.walk && crawl.id === params.get("crawl"));
  if (!sharedWalk?.walk) return MapArrivalShell({ placeArrival, ukNationalBrowse, nationalWalk });
  return (
    <>
      <CuratedWalkOpening name={sharedWalk.name} walk={sharedWalk.walk} />
      <Suspense fallback={<MapLoadingSkeleton routeLevel />}>
        <MapArrivalShell placeArrival={placeArrival} ukNationalBrowse={ukNationalBrowse} />
      </Suspense>
    </>
  );
}

async function MapArrivalShell({ placeArrival, ukNationalBrowse, nationalWalk = false }: {
  nationalWalk?: boolean;
  placeArrival: ReturnType<typeof placeArrivalFor>;
  ukNationalBrowse: boolean;
}) {
  const zonePintIndex = await loadZonePintIndex();
  // London's bundled prices date the London map only: a UK-wide browse or an
  // uncovered place arrival opens somewhere those prices do not describe.
  const pricesReadLine =
    placeArrival || ukNationalBrowse || nationalWalk
      ? null
      : mapPricesReadLineFor("london", zonePintIndex);
  return (
    <>
      <PubMaxingShell
        cityId="london"
        placeArrival={placeArrival}
        ukNationalBrowse={ukNationalBrowse}
        nationalWalk={nationalWalk}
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
