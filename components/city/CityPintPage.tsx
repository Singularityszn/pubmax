import type { Metadata } from "next";
import Link from "next/link";
import PendingLink from "@/components/nav/PendingLink";
import { notFound } from "next/navigation";

import GuidePubClicks from "@/components/guides/GuidePubClicks";
import AreaPintAnswer, { areaPintDescription, areaPintFaq } from "@/components/drinks/AreaPintAnswer";
import PricedLandingRows from "@/components/drinks/PricedLandingRows";
import PubDirectory from "@/components/listing/PubDirectory";
import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import Screen from "@/components/ui/screen";
import { checkedTitle } from "@/lib/answerFirst";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import {
  cityDrinkLandingRoute,
  cityLandingRoute,
  cityLandingTitle,
  type CityDrinkLanding,
  type CityPintLanding,
} from "@/lib/cityPintLanding";
import { cityPintJsonLd, loadCityPages, loadCityPintLanding } from "@/lib/cityPintLanding.server";
import { loadDrinkBrandLandings } from "@/lib/drinkBrandLanding.server";
import { loadTownPages } from "@/lib/ukTownPints.server";
import { pricedLandingCountLabel } from "@/lib/pricedLanding";

import "@/components/drinks/drinkBrandDirectory.css";
import "@/components/listing/listing.css";

export type CityPintParams = { params: Promise<{ city: string; brand?: string }> };

export async function cityPintStaticParams(): Promise<Array<{ city: string }>> {
  const [cities, towns] = await Promise.all([loadCityPages(), loadTownPages()]);
  return [...cities.keys(), ...towns.keys()].map((city) => ({ city }));
}

export async function cityDrinkStaticParams(): Promise<Array<{ city: string; brand: string }>> {
  const [cities, towns] = await Promise.all([loadCityPages(), loadTownPages()]);
  return [...cities.values(), ...towns.values()].flatMap(({ drinks }) =>
    drinks.map(({ citySlug, brandSlug }) => ({ city: citySlug, brand: brandSlug })),
  );
}

async function landingFor({ params }: CityPintParams) {
  const { city, brand } = await params;
  // Towns first: their file is small, and a city read opens the national price bundle.
  const town = (await loadTownPages()).get(city);
  const pages = town ? { ...town, city: town.town } : await loadCityPintLanding(city);
  if (!pages) return null;
  const mapHref = town?.mapHref ?? cityMapShareUrl(city);
  if (brand === undefined) {
    return { mapHref, nearby: town?.nearby ?? [], landing: pages.city, beers: pages.drinks, directory: pages.directory };
  }
  const landing = pages.drinks.find((page) => page.brandSlug === brand);
  return landing ? { mapHref, nearby: [], landing, beers: pages.drinks.filter((page) => page !== landing), directory: null } : null;
}

function canonicalFor(landing: CityPintLanding | CityDrinkLanding): string {
  return "brandSlug" in landing ? cityDrinkLandingRoute(landing) : cityLandingRoute(landing.citySlug);
}

export async function cityPintMetadata(props: CityPintParams): Promise<Metadata> {
  const page = await landingFor(props);
  if (!page) return { title: "Places", robots: { index: false, follow: false } };
  const { landing } = page;
  const title = checkedTitle(cityLandingTitle(landing), landing.rows.map((row) => row.observedAt));
  const description = areaPintDescription(landing);
  const canonical = canonicalFor(landing);
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { title, description, type: "website", url: canonical },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** A city or town's cheapest listed pints, or one beer there: prerendered, one copy for every visitor. */
export default async function CityPintPage(props: CityPintParams) {
  const page = await landingFor(props);
  if (!page) notFound();
  const { landing, beers, mapHref, nearby } = page;
  const drink = "brandSlug" in landing ? landing : null;
  const londonBeerPage = drink
    ? (await loadDrinkBrandLandings()).some((row) => row.slug === drink.brandSlug)
    : false;
  const cityHref = cityLandingRoute(landing.citySlug);

  return (
    <main id="main" className="drinkBrandAreaLanding listingShell" data-pub-guide="">
      <GuidePubClicks />
      <JsonLd data={cityPintJsonLd(landing, areaPintFaq(landing))} />
      <SiteNav />
      <Screen
        kicker={
          <>
            <Link prefetch={false} href="/places">Places</Link> ·{" "}
            {drink ? <Link<string> prefetch={false} href={cityHref}>{landing.areaName}</Link> : landing.areaName}
            {drink ? (
              <>
                {" · "}
                {londonBeerPage
                  ? <Link prefetch={false} href={`/drink/${encodeURIComponent(drink.brandSlug)}`}>{drink.brandLabel}</Link>
                  : drink.brandLabel}
              </>
            ) : null}
          </>
        }
        title={cityLandingTitle(landing)}
        answer={<AreaPintAnswer landing={landing} />}
        primary={<PendingLink href={mapHref}>Open {landing.areaName} on the map</PendingLink>}
      >
        <section className="drinkBrandDirectory__prices" aria-labelledby="city-price-heading">
          <div className="drinkBrandDirectory__sectionHead">
            <h2 id="city-price-heading">The pubs</h2>
            <span className="drinkBrandDirectory__sectionCount">
              {pricedLandingCountLabel(landing.totalPricedVenues, landing.rows.length)}
            </span>
          </div>
          <PricedLandingRows rows={landing.rows} />
          {page.directory ? <PubDirectory places={page.directory} area={landing.areaName} /> : null}
        </section>

        {beers.length > 0 ? (
          <nav className="drinkBrandDirectory__areas" aria-labelledby="city-beers-heading">
            <h2 id="city-beers-heading">{drink ? `Other beers in ${landing.areaName}` : "By beer"}</h2>
            <ul>
              {beers.map((beer) => (
                <li key={beer.brandSlug}>
                  <Link<string> prefetch={false} href={cityDrinkLandingRoute(beer)}>
                    Cheapest {beer.brandLabel} in {beer.areaName}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}

        {nearby.length > 0 ? (
          <nav className="drinkBrandDirectory__areas" aria-labelledby="town-nearby-heading">
            <h2 id="town-nearby-heading">Nearby</h2>
            <ul>
              {nearby.map(({ href, name }) => (
                <li key={href}>
                  <Link<string> prefetch={false} href={href}>Cheapest pints in {name}</Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </Screen>
    </main>
  );
}
