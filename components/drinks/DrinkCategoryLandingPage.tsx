import type { Metadata, Route } from "next";

import DrinkCategoryLandingContent, { drinkCategoryAnswer, drinkCategoryFaq, drinkCategoryTitle } from "@/components/drinks/DrinkCategoryLandingContent";
import GuidePubClicks from "@/components/guides/GuidePubClicks";
import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import { checkedTitle } from "@/lib/answerFirst";
import { loadDrinkBrandLandings } from "@/lib/drinkBrandLanding.server";
import { drinkCategoryRoute, type DrinkCategoryLanding } from "@/lib/drinkCategoryLanding";
import { loadDrinkCategoryBoroughLandings, loadDrinkCategoryLandings } from "@/lib/drinkCategoryLanding.server";
import { pricedLandingJsonLd } from "@/lib/pricedLanding";

import "@/components/drinks/drinkBrandDirectory.css";

export function drinkCategoryMetadata(landing: DrinkCategoryLanding): Metadata {
  const title = checkedTitle(drinkCategoryTitle(landing), landing.rows.map((row) => row.observedAt));
  const description = `${drinkCategoryAnswer(landing).text} ${landing.totalPricedVenues} ${landing.place?.name ?? "London"} pubs list a price for ${landing.page.article} ${landing.page.serving}.`;
  const canonical = drinkCategoryRoute(landing);
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { title, description, type: "website", url: canonical },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** The London page links down to each borough. A borough page links up, then across. */
async function morePrices(landing: DrinkCategoryLanding) {
  const [london, boroughs, brands] = await Promise.all([
    loadDrinkCategoryLandings(),
    loadDrinkCategoryBoroughLandings(),
    landing.place ? [] : loadDrinkBrandLandings(),
  ]);
  const same = (other: DrinkCategoryLanding) => other.page.slug === landing.page.slug && other.place?.slug === landing.place?.slug;
  return [
    ...[...london, ...boroughs]
      .filter((other) => !same(other) && (other.page.slug === landing.page.slug || !other.place))
      .map((other) => ({ href: drinkCategoryRoute(other) as Route, label: `${other.page.label} in ${other.place?.name ?? "London"}` })),
    ...brands.slice(0, 6).map((brand) => ({ href: `/drink/${encodeURIComponent(brand.slug)}` as Route, label: `Cheapest ${brand.brandLabel} pints in London` })),
  ];
}

/** A drink that is not a pint, across London or in one borough: prerendered, one copy for every visitor. */
export default async function DrinkCategoryLandingPage({ landing }: { landing: DrinkCategoryLanding }) {
  const title = drinkCategoryTitle(landing);
  return (
    <main id="main" className="drinkBrandLanding" data-pub-guide="">
      <GuidePubClicks />
      <JsonLd
        data={pricedLandingJsonLd({
          breadcrumb: [
            { name: "Map", path: "/map" },
            ...(landing.place ? [{ name: landing.place.name, path: `/borough/${encodeURIComponent(landing.place.slug)}` }] : []),
            { name: landing.place ? `${landing.page.label} in ${landing.place.name}` : landing.page.label, path: drinkCategoryRoute(landing) },
          ],
          listName: title,
          rows: landing.rows,
          faq: drinkCategoryFaq(landing),
        })}
      />
      <SiteNav />
      <DrinkCategoryLandingContent landing={landing} otherPages={await morePrices(landing)} />
    </main>
  );
}
