import GuidePubClicks from "@/components/guides/GuidePubClicks";
import type { Metadata } from "next";
import Link from "next/link";
import PendingLink from "@/components/nav/PendingLink";
import { notFound, permanentRedirect } from "next/navigation";
import { Fragment } from "react";

import AreaPintAnswer, { areaPintDescription, areaPintFaq } from "@/components/drinks/AreaPintAnswer";
import PricedLandingRows from "@/components/drinks/PricedLandingRows";
import SiteNav from "@/components/nav/SiteNav";
import Screen from "@/components/ui/screen";
import JsonLd from "@/components/seo/JsonLd";
import { areaCanonicalRoute, areaLandingRoute } from "@/lib/areaLanding";
import { areaLandingJsonLd, loadAreaLanding, loadAreaLandings } from "@/lib/areaLanding.server";
import { loadDrinkBrandAreaLandings } from "@/lib/drinkBrandAreaLanding.server";
import { londonNightHref } from "@/lib/planNightStart.server";
import { mapAreaHref } from "@/lib/mapAreaArrival";
import { getNightAreasForCity, type NightArea } from "@/lib/nightAreas";
import {
  pricedLandingCountLabel,
} from "@/lib/pricedLanding";
import { REGIONAL_PRICE_WINDOW_DAYS } from "@/lib/regionalPubPints.server";
import { stations } from "@/lib/stationPageStations";
import { stationLabels, stationQuery, stationSlug } from "@/lib/stationSearch";
import { slugifyVenueName } from "@/lib/venuePermalinkSlug";
import { formatPrice } from "@/lib/venues";

import "@/components/drinks/drinkBrandDirectory.css";
import "@/components/listing/listing.css";

// /area/{slug}: the cheapest listed pints in one London Night Area (SEO audit
// #2126, finding 17). An area with PRICED_LANDING_PUBLICATION_FLOORS.area
// priced pubs has a page (lib/areaLanding.ts). Every other name keeps the old
// answer: a catalogue slug, name or alias that matches exactly one area
// redirects, to that area's page when it has one and to its map area when it
// does not. Unknown or ambiguous names are a 404.
//
// THIS DOCUMENT IS PRERENDERED on the same terms as the area-by-drink pages
// below it (proxy.ts CDN_CACHED_DOCUMENT_ROUTES): no nonce, no per-request
// read, an hour's ISR window. A per-request render of the 71-row Piccadilly &
// Soho page measured 227 to 288 ms of server time, over the 150 ms floor. Every
// name the page answers is a static param, so a redirect is prerendered too
// and an unknown name is a 404 with no render at all.
export const dynamic = "force-static";
export const revalidate = 3600;
export const dynamicParams = false;

type PageProps = { params: Promise<{ slug: string }> };

const stationGuides = stations.map(({ name }) => ({ labels: stationLabels(name), slug: stationSlug(name) }));

function stationAnchor(name: string) {
  const { needle } = stationQuery(name);
  const [guide, other] = stationGuides.filter(({ labels }) => labels.includes(needle));
  if (!guide || other) return name;
  return <Link prefetch={false} href={`/stations/${guide.slug}`}>{name}</Link>;
}

function areaNameSlugs(area: NightArea): string[] {
  return [area.slug, ...[area.name, ...area.aliases].map((name) => slugifyVenueName(name))];
}

function matchingArea(slug: string): NightArea | null {
  const matches = getNightAreasForCity("london").filter((area) => areaNameSlugs(area).includes(slug));
  return matches.length === 1 ? matches[0]! : null;
}

export function generateStaticParams(): Array<{ slug: string }> {
  const slugs = new Set(
    getNightAreasForCity("london")
      .flatMap(areaNameSlugs)
      .filter((slug) => slug && matchingArea(slug) !== null),
  );
  return [...slugs].map((slug) => ({ slug }));
}

/** An undated or older price stays on the page and out of the title, which carries no date. */
function readWithinPriceWindow(observedAt?: string | null): boolean {
  return Boolean(observedAt) && Date.now() - Date.parse(observedAt!) <= REGIONAL_PRICE_WINDOW_DAYS * 86_400_000;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const landing = await loadAreaLanding(slug);
  if (!landing) return { title: "Area", robots: { index: false, follow: false } };

  const cheapestInside = landing.rows.find((row) => !row.nearbyArea);
  const title = `Cheap pubs in ${landing.areaName}${cheapestInside && readWithinPriceWindow(cheapestInside.observedAt) ? ` - pints from ${formatPrice(cheapestInside.priceGbp)}` : ""}`;
  const description = areaPintDescription(landing);
  const canonical = areaCanonicalRoute(landing);
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { title, description, type: "website", url: canonical },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function AreaPage({ params }: PageProps) {
  const { slug } = await params;
  const landing = await loadAreaLanding(slug);
  if (!landing) {
    const area = matchingArea(slug);
    if (!area) notFound();
    // An empty read is a failed read, not an area with no prices. Throwing keeps
    // the last good copy; a redirect would be cached for the whole ISR window.
    if ((await loadAreaLandings()).length === 0) throw new Error("venue dataset unavailable");
    const canonical = await loadAreaLanding(area.slug);
    // eslint-disable-next-line no-restricted-syntax -- a literal dynamic route needs RouteType inference
    permanentRedirect(canonical ? areaLandingRoute(area.slug) : mapAreaHref(area));
  }

  const area = matchingArea(landing.areaSlug)!;
  const [brands, nightHref] = await Promise.all([
    loadDrinkBrandAreaLandings(),
    londonNightHref(landing.rows.map((row) => row.venueId)),
  ]);
  const brandPages = brands.filter(
    (pair) => pair.areaSlug === landing.areaSlug,
  );

  return (
    <main id="main" className="drinkBrandAreaLanding areaLanding listingShell" data-pub-guide="">
      <GuidePubClicks />
      <JsonLd data={areaLandingJsonLd(landing, areaPintFaq(landing))} />
      <SiteNav />
      <Screen
        kicker={<><Link prefetch={false} href="/map">London map</Link> · {landing.areaName}</>}
        title={`Cheapest pints in ${landing.areaName}`}
        answer={<AreaPintAnswer landing={landing} />}
        primary={<PendingLink href={mapAreaHref(area)}>Open {landing.areaName} on the map</PendingLink>}
        secondary={nightHref ? <Link<string> prefetch={false} href={nightHref} data-guide-plan>Plan a night</Link> : undefined}
      >
        <section className="drinkBrandDirectory__prices" aria-labelledby="area-price-heading">
          <div className="drinkBrandDirectory__sectionHead">
            <h2 id="area-price-heading">The pubs</h2>
            <span className="drinkBrandDirectory__sectionCount">
              {pricedLandingCountLabel(landing.totalPricedVenues, landing.rows.length)}
            </span>
          </div>
          <PricedLandingRows rows={landing.rows} />
        </section>

        {landing.transportAnchors.length > 0 ? (
          <section className="drinkBrandDirectory__prices" aria-labelledby="area-stations-heading">
            <div className="drinkBrandDirectory__sectionHead">
              <h2 id="area-stations-heading">Stations</h2>
            </div>
            <p className="drinkBrandDirectory__summary">
              The area is planned around {landing.transportAnchors.map((name, index) => (
                <Fragment key={name}>{index > 0 ? ", " : null}{stationAnchor(name)}</Fragment>
              ))}.
            </p>
          </section>
        ) : null}

        {brandPages.length > 0 ? (
          <nav className="drinkBrandDirectory__areas" aria-labelledby="area-brands-heading">
            <h2 id="area-brands-heading">By beer</h2>
            <ul>
              {brandPages.map((pair) => (
                <li key={pair.brandSlug}>
                  <Link
                    href={`/area/${encodeURIComponent(pair.areaSlug)}/drink/${encodeURIComponent(pair.brandSlug)}`}
                  >
                    Cheapest {pair.brandLabel} in {pair.areaName}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </Screen>
    </main>
  );
}
