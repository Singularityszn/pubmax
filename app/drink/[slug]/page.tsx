import GuidePubClicks from "@/components/guides/GuidePubClicks";
import type { Metadata, Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import DrinkBrandLandingContent, { drinkBrandAnswer, drinkBrandFaq } from "@/components/drinks/DrinkBrandLandingContent";
import DrinkCategoryLandingContent, { drinkCategoryAnswer, drinkCategoryFaq, drinkCategoryTitle } from "@/components/drinks/DrinkCategoryLandingContent";
import { checkedTitle } from "@/lib/answerFirst";
import RegionalDrinkPrices from "@/components/drinks/RegionalDrinkPrices";
import { loadRegionalPubPints, REGIONAL_PRICE_WINDOW_DAYS } from "@/lib/regionalPubPints.server";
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
import type { DrinkCategoryLanding } from "@/lib/drinkCategoryLanding";
import { loadDrinkCategoryLanding, loadDrinkCategoryLandings } from "@/lib/drinkCategoryLanding.server";
import { loadMapSelectableVenueIds } from "@/lib/mapEagerVenueIndex.server";
import {
  pricedLandingBrandAreaLinks,
  pricedLandingJsonLd,
} from "@/lib/pricedLanding";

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
  const [brands, categories] = await Promise.all([loadDrinkBrandLandings(), loadDrinkCategoryLandings()]);
  return [...brands.map(({ slug }) => ({ slug })), ...categories.map(({ page }) => ({ slug: page.slug }))];
}

const categoryRoute = (landing: DrinkCategoryLanding) => `/drink/${landing.page.slug}` as Route;

function categoryMetadata(landing: DrinkCategoryLanding): Metadata {
  const title = checkedTitle(drinkCategoryTitle(landing), landing.rows.map((row) => row.observedAt));
  const description = `${drinkCategoryAnswer(landing).text} ${landing.totalPricedVenues} London pubs list a price for a ${landing.page.serving}.`;
  const canonical = categoryRoute(landing);
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { title, description, type: "website", url: canonical },
    twitter: { card: "summary_large_image", title, description },
  };
}

async function DrinkCategoryLandingPage({ landing }: { landing: DrinkCategoryLanding }) {
  const [categories, brands] = await Promise.all([loadDrinkCategoryLandings(), loadDrinkBrandLandings()]);
  const otherPages = [
    ...categories.filter((other) => other.page.slug !== landing.page.slug)
      .map((other) => ({ href: categoryRoute(other), label: drinkCategoryTitle(other) })),
    ...brands.slice(0, 6).map((brand) => ({ href: `/drink/${encodeURIComponent(brand.slug)}` as Route, label: `Cheapest ${brand.brandLabel} pints in London` })),
  ];
  return (
    <main id="main" className="drinkBrandLanding" data-pub-guide="">
      <GuidePubClicks />
      <JsonLd
        data={pricedLandingJsonLd({
          breadcrumb: [{ name: "Map", path: "/map" }, { name: landing.page.label, path: categoryRoute(landing) }],
          listName: drinkCategoryTitle(landing),
          rows: landing.rows,
          faq: drinkCategoryFaq(landing),
        })}
      />
      <SiteNav />
      <DrinkCategoryLandingContent landing={landing} otherPages={otherPages} />
    </main>
  );
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const category = await loadDrinkCategoryLanding(slug);
  if (category) return categoryMetadata(category);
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
      <p className="drinkBrandDirectory__context">
        Choosing with friends? <Link href="/plan#compare-pubs" prefetch={false}>Compare the same order at up to three pubs</Link>.
      </p>
    </main>
  );
}
