import type { Metadata, Route } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import GuidePubClicks from "@/components/guides/GuidePubClicks";
import JsonLd from "@/components/seo/JsonLd";
import SiteNav from "@/components/nav/SiteNav";
import { displayDrinkName, plainDashes } from "@/components/listing/displayCase";
import { RowList, RowListItem } from "@/components/ui/row-list";
import Screen from "@/components/ui/screen";
import CrawlReceiptGate from "@/components/wild/CrawlReceiptGate";
import PintLineGate from "@/components/wild/PintLineGate";
import { appPageTitle, BRAND_NAME, metadataSiteName } from "@/lib/brandNaming";
import { formatGbp, formatPence } from "@/lib/formatGbp";

import {
  buildNamedRoute,
  namedRouteCrawl,
  namedRouteDescription,
  namedRoutePath,
  namedRouteTitle,
  NAMED_ROUTES,
  straightLineMinutesLabel,
  type NamedRouteSlug,
  type NamedRouteStop,
} from "@/lib/namedRoutes";
import { getCity } from "@/lib/cities";
import { CITY_CRAWL_ROUTES, cityCrawlRouteFromSlug, cityCrawlRoutePath } from "@/lib/cityCrawlRoutes";
import { cityRouteCrawl, loadCityCrawlRoute } from "@/lib/cityCrawlRoutes.server";
import { pricedLandingJsonLd } from "@/lib/pricedLanding";
import { lineCrawlFromSlug, lineCrawls } from "@/lib/lineCrawls.server";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { loadGroupedVenues } from "@/lib/venueDataset";
import { wildCrawlFromNamedRoute } from "@/lib/wildPintLineRoute";
import { crawlRound, missingStopsText } from "@/lib/wildPintLineCrawl";

import LineCrawlPage, { lineCrawlMetadata } from "./LineCrawlPage";
import "@/components/listing/listing.css";

// A named route page (SEO audit #2126, findings 15, 16 and 26): one curated
// crawl, its stops in order, each stop's listed pint,
// and the straight-line walk between stops. The
// namespace is /routes; /crawls/[slug] belongs to user Crawl Stories.
//
// THIS DOCUMENT IS PRERENDERED (captain's decision, 30 Oct 2026, recorded in
// proxy.ts beside CDN_CACHED_DOCUMENT_ROUTES): it drops the per-request CSP
// nonce so the Vercel CDN can hold it. It renders only bundled data and reads
// no cookie, no header and no search param. `__tests__/cdnCachedDocuments.test.ts`
// holds both rules.
export const dynamic = "force-static";
// The dataset changes only on a deploy, so an hour is the same quiet ceiling
// the other SEO route shapes take.
export const revalidate = 3600;
// Only registered routes render.
export const dynamicParams = false;

export function generateStaticParams(): Array<{ slug: string }> {
  return [...NAMED_ROUTES, ...CITY_CRAWL_ROUTES, ...lineCrawls].map(({ slug }) => ({ slug }));
}

type PageProps = { params: Promise<{ slug: string }> };

function isNamedRouteSlug(slug: string): slug is NamedRouteSlug {
  return NAMED_ROUTES.some((route) => route.slug === slug);
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const line = lineCrawlFromSlug(slug);
  if (line) return lineCrawlMetadata(line);
  const city = cityCrawlRouteFromSlug(slug);
  const crawl = city ? await cityRouteCrawl(city) : namedRouteCrawl(slug);
  if (!crawl || (!city && !isNamedRouteSlug(slug))) {
    return { title: "Pub crawl route", robots: { index: false, follow: false } };
  }
  // The layout's template adds the brand to the document title. The share
  // card is not templated, so it carries the brand itself.
  const title = city?.title ?? namedRouteTitle(crawl);
  const cardTitle = appPageTitle(title);
  const description = namedRouteDescription(crawl, plainDashes(crawl.blurb));
  const canonical = `/routes/${slug}`;
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title: cardTitle,
      description,
      type: "article",
      url: canonical,
      siteName: metadataSiteName(),
      images: ["/og.png"],
    },
    twitter: { card: "summary", title: cardTitle, description },
  };
}

function stopMeta(stop: NamedRouteStop) {
  const place = `${[stop.address, stop.area].filter(Boolean).join(", ")}.`;
  const pint = stop.pint
    ? `${displayDrinkName(stop.pint.drinkName)}.`
    : "No listed price.";
  const leg = stop.legKm !== null ? `${straightLineMinutesLabel(stop.legKm)} from the stop before.` : null;
  return [place, pint, leg].filter(Boolean).join(" ");
}

async function loadLondonRoute(slug: string) {
  if (!isNamedRouteSlug(slug)) notFound();
  const [venues, listings] = await Promise.all([loadGroupedVenues(), readCityVenueIndex(getCity("london"))]);
  // A dataset we could not read is never held: the page throws, so ISR keeps
  // the last good copy (or holds nothing) and the next request reads again.
  // A cached page of empty stops would stand for the whole window.
  if (!listings?.size || venues.length === 0) throw new Error("venue dataset unavailable");
  const route = buildNamedRoute(slug, venues, listings);
  if (!route) notFound();
  return { route, venues, title: route.crawl.name, path: namedRoutePath(slug), partTotal: false };
}

async function loadRoute(slug: string) {
  const city = cityCrawlRouteFromSlug(slug);
  if (!city) return loadLondonRoute(slug);
  const { route, venues, fallback } = await loadCityCrawlRoute(city);
  if (fallback) redirect<string>(fallback);
  return { route, venues, title: city.title, path: cityCrawlRoutePath(city.slug), partTotal: true };
}

export default async function NamedRoutePage({ params }: PageProps) {
  const { slug } = await params;
  const line = lineCrawlFromSlug(slug);
  if (line) return <LineCrawlPage line={line} />;
  const { route, venues, title, path, partTotal } = await loadRoute(slug);
  const { crawl, stops, totalKm } = route;
  const stopCount = crawl.venueIds.length;
  // The same stops, prices and walks feed the diagram and the receipt.
  const wildCrawl = wildCrawlFromNamedRoute(route, venues, displayDrinkName);
  const cost = crawlRound(wildCrawl.stops, 1, stopCount);

  return (
    <main id="main" className="routePage listingShell" data-pub-guide="">
      {stops.length > 0 && !route.missingVenueIds.length && <JsonLd data={pricedLandingJsonLd({
        breadcrumb: [
          { name: BRAND_NAME, path: "/" },
          { name: "Crawl routes", path: "/crawls" },
          { name: title, path },
        ],
        listName: `${crawl.name} stops`,
        rows: stops.map((stop) => ({
          rank: stop.position,
          venueId: stop.venueId,
          venueName: stop.name,
          branchAddress: stop.address,
          observedAt: stop.pint?.readDay,
        })),
      })} />}
      <GuidePubClicks />
      <SiteNav active="crawls" />
      <Screen
        kicker="Pub crawl route"
        title={title}
        lede={<>
          {plainDashes(crawl.blurb)}{" "}
          {cost.pricedStops === stopCount && stopCount > 0
            ? `One listed pint at each stop comes to ${formatPence(cost.eachPence)} per person.`
            : partTotal && cost.pricedStops > 0
              ? `A listed pint at ${cost.pricedStops} of the ${stopCount} stops comes to ${formatPence(cost.eachPence)} per person.`
              : null}
        </>}
        primary={
          <Link<string> prefetch={false} href={route.mapHref} aria-label={`Plan the ${crawl.name} crawl on the map`}>
            Plan this crawl
          </Link>
        }
        secondary={<Link href="/crawls">All crawl routes</Link>}
      >
        <PintLineGate crawl={wildCrawl} />
        <p className="listingSectionDek">
          {stopCount} stops, first to last.{" "}
          {totalKm !== null
            ? `The whole route is ${straightLineMinutesLabel(totalKm)}.`
            : "We cannot place every stop, so we show no route total."}{" "}
          Free to follow, and nobody leads it.
        </p>
        {missingStopsText(route.missingVenueIds.length) ? (
          <p className="listingSectionDek">{missingStopsText(route.missingVenueIds.length)}</p>
        ) : null}
        <RowList label={`${crawl.name} stops`} className="listingRead">
          {stops.map((stop) => (
            <RowListItem
              key={stop.venueId}
              lead={stop.position}
              href={`/pubs/${encodeURIComponent(stop.venueId)}#ledger` as Route}
              title={stop.name}
              meta={stopMeta(stop)}
              trailing={stop.pint ? formatGbp(stop.pint.priceGbp) : undefined}
            />
          ))}
        </RowList>
        <CrawlReceiptGate crawl={wildCrawl} />
      </Screen>
    </main>
  );
}
