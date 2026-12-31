import GuidePubClicks from "@/components/guides/GuidePubClicks";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import DrinkBrandLandingContent, { drinkBrandAnswer, drinkBrandFaq } from "@/components/drinks/DrinkBrandLandingContent";
import DrinkCategoryLandingPage, { drinkCategoryMetadata } from "@/components/drinks/DrinkCategoryLandingPage";
import GuinnessZeroPage, { guinnessZeroMetadata } from "@/components/drinks/GuinnessZeroPage";
import { checkedTitle } from "@/lib/answerFirst";
import RegionalDrinkPrices from "@/components/drinks/RegionalDrinkPrices";
import { REGIONAL_PRICE_WINDOW_DAYS } from "@/lib/regionalPriceWindow";
import { loadRegionalPubPints } from "@/lib/regionalPubPints.server";
import { cityDrinkLandingRoute } from "@/lib/cityPintLanding";
import { loadCityPages } from "@/lib/cityPintLanding.server";
import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import {
  drinkBrandLandingJsonLd,
  loadDrinkBrandLanding,
  loadDrinkBrandLandings,
} from "@/lib/drinkBrandLanding.server";
import { loadDrinkBrandAreaLandingsForBrand } from "@/lib/drinkBrandAreaLanding.server";
import { loadDrinkCategoryLanding, loadDrinkCategoryLandings } from "@/lib/drinkCategoryLanding.server";
import { GUINNESS_ZERO_ROUTE, GUINNESS_ZERO_SLUG } from "@/lib/guinnessZero";
import { loadGuinnessZeroLanding } from "@/lib/guinnessZero.server";
import { loadMapSelectableVenueIds } from "@/lib/mapEagerVenueIndex.server";
import { pricedLandingBrandAreaLinks } from "@/lib/pricedLanding";

import "@/components/drinks/drinkBrandDirectory.css";

type PageProps = { params: Promise<{ slug: string }> };

// THIS DOCUMENT IS PRERENDERED (task vercel-f2-seo-cdn, recorded in proxy.ts
// beside CDN_CACHED_DOCUMENT_ROUTES): it drops the per-request CSP nonce so the
// Vercel CDN can hold it. It renders only bundled data and reads no cookie, no
// header and no search param. `__tests__/cdnCachedDocuments.test.ts` holds
// both rules.
export const dynamic = "force-static";
// The data changes only on a deploy, so an hour is the same quiet ceiling
// `/map` takes: it bounds how long a stale copy can outlive a change nobody
// redeployed for.
export const revalidate = 3600;
// Only a slug the loader publishes renders at all.
export const dynamicParams = false;

export async function generateStaticParams(): Promise<Array<{ slug: string }>> {
  const [brands, categories, zero] = await Promise.all([loadDrinkBrandLandings(), loadDrinkCategoryLandings(), loadGuinnessZeroLanding()]);
  return [
    ...brands.map(({ slug }) => ({ slug })),
    ...categories.map(({ page }) => ({ slug: page.slug })),
    ...(zero ? [{ slug: GUINNESS_ZERO_SLUG }] : []),
  ];
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const category = await loadDrinkCategoryLanding(slug);
  if (category) return drinkCategoryMetadata(category);
  const zero = slug === GUINNESS_ZERO_SLUG ? await loadGuinnessZeroLanding() : null;
  if (zero) return guinnessZeroMetadata(zero);
  const landing = await loadDrinkBrandLanding(slug);

  if (!landing) {
    return {
      title: "Drink",
      robots: { index: false, follow: false },
    };
  }

  const title = checkedTitle(`Cheapest ${landing.brandLabel} pints in London`, landing.rows.map((row) => row.observedAt));
  const description = `${drinkBrandAnswer(landing).text} ${landing.totalPricedVenues} London pubs list a ${landing.brandLabel} pint.`;
  const canonical = `/drink/${encodeURIComponent(landing.slug)}`;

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

export default async function DrinkBrandLandingPage({ params }: PageProps) {
  const { slug } = await params;
  const category = await loadDrinkCategoryLanding(slug);
  if (category) return <DrinkCategoryLandingPage landing={category} />;
  const zero = slug === GUINNESS_ZERO_SLUG ? await loadGuinnessZeroLanding() : null;
  if (zero) return <GuinnessZeroPage landing={zero} />;
  const landing = await loadDrinkBrandLanding(slug);
  if (!landing) notFound();

  const [mapSelectableVenueIds, areaLandings, regions, cityPages] = await Promise.all([
    loadMapSelectableVenueIds(),
    loadDrinkBrandAreaLandingsForBrand(landing.slug),
    loadRegionalPubPints({ days: REGIONAL_PRICE_WINDOW_DAYS }),
    loadCityPages().catch(() => null),
  ]);
  const cityBeerPages = [...(cityPages?.values() ?? [])].flatMap(({ drinks }) =>
    drinks.filter((page) => page.brandSlug === landing.slug).map((page) => ({ href: cityDrinkLandingRoute(page), city: page.areaName })),
  );

  return (
    <main id="main" className="drinkBrandLanding" data-pub-guide="">
      <GuidePubClicks />
      <JsonLd data={drinkBrandLandingJsonLd(landing, drinkBrandFaq(landing))} />
      <SiteNav />
      <DrinkBrandLandingContent
        landing={landing}
        mapSelectableVenueIds={mapSelectableVenueIds}
        areaPages={pricedLandingBrandAreaLinks(landing.slug, areaLandings)}
      />
      {regions && <RegionalDrinkPrices regions={regions} brand={landing.brandLabel} slug={landing.slug} cityPages={cityBeerPages} />}
      {landing.slug === "guinness" && await loadGuinnessZeroLanding() ? (
        <p className="drinkBrandDirectory__context">
          <Link<string> prefetch={false} href={GUINNESS_ZERO_ROUTE}>Guinness 0.0 prices in UK pubs</Link>
        </p>
      ) : null}
      <p className="drinkBrandDirectory__context">
        Choosing with friends? <Link href="/plan#compare-pubs" prefetch={false}>Compare up to three pubs</Link>.
      </p>
    </main>
  );
}
