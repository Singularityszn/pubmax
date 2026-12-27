import GuidePubClicks from "@/components/guides/GuidePubClicks";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { areaPintDescription, areaPintFaq } from "@/components/drinks/AreaPintAnswer";
import { checkedTitle } from "@/lib/answerFirst";
import DrinkBrandAreaLandingContent from "@/components/drinks/DrinkBrandAreaLandingContent";
import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import {
  drinkBrandAreaLandingJsonLd,
  drinkBrandAreaLandingRoute,
  loadDrinkBrandAreaLanding,
  loadDrinkBrandAreaLandings,
} from "@/lib/drinkBrandAreaLanding.server";
import { londonNightHref } from "@/lib/planNightStart.server";
import { loadMapSelectableVenueIds } from "@/lib/mapEagerVenueIndex.server";


import "@/components/drinks/drinkBrandDirectory.css";
import "@/components/listing/listing.css";

type PageProps = {
  params: Promise<{ slug: string; brand: string }>;
};

// THIS DOCUMENT IS PRERENDERED on the same terms as app/drink/[slug]/page.tsx
// (task vercel-f2-seo-cdn, proxy.ts CDN_CACHED_DOCUMENT_ROUTES): no nonce, no
// per-request read, an hour's ISR window. Only a published pair renders.
export const dynamic = "force-static";
export const revalidate = 3600;
export const dynamicParams = false;

export async function generateStaticParams(): Promise<
  Array<{ slug: string; brand: string }>
> {
  return (await loadDrinkBrandAreaLandings()).map(({ areaSlug, brandSlug }) => ({
    slug: areaSlug,
    brand: brandSlug,
  }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug, brand } = await params;
  const landing = await loadDrinkBrandAreaLanding(slug, brand);

  if (!landing) {
    return {
      title: "Drink by area",
      robots: { index: false, follow: false },
    };
  }

  const title = checkedTitle(`Cheapest ${landing.brandLabel} pints in ${landing.areaName}`, landing.rows.map((row) => row.observedAt));
  const description = areaPintDescription(landing);
  const canonical = drinkBrandAreaLandingRoute(landing);

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      type: "website",
      url: canonical,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export default async function DrinkBrandAreaLandingPage({
  params,
}: PageProps) {
  const { slug, brand } = await params;
  const landing = await loadDrinkBrandAreaLanding(slug, brand);
  if (!landing) notFound();

  const [mapSelectableVenueIds, nightHref] = await Promise.all([
    loadMapSelectableVenueIds(),
    londonNightHref(landing.rows.map((row) => row.venueId)),
  ]);

  return (
    <main id="main" className="drinkBrandAreaLanding listingShell" data-pub-guide="">
      <GuidePubClicks />
      <JsonLd data={drinkBrandAreaLandingJsonLd(landing, areaPintFaq(landing))} />
      <SiteNav />
      <DrinkBrandAreaLandingContent
        landing={landing}
        nightHref={nightHref}
        mapSelectableVenueIds={mapSelectableVenueIds}
      />
    </main>
  );
}
