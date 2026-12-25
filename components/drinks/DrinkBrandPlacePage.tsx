import type { Metadata } from "next";
import { notFound } from "next/navigation";

import GuidePubClicks from "@/components/guides/GuidePubClicks";
import { areaPintDescription, areaPintFaq } from "@/components/drinks/AreaPintAnswer";
import DrinkBrandPlaceLandingContent from "@/components/drinks/DrinkBrandPlaceLandingContent";
import SiteNav from "@/components/nav/SiteNav";
import JsonLd from "@/components/seo/JsonLd";
import { checkedTitle } from "@/lib/answerFirst";
import { drinkBrandPlaceRoute, drinkBrandPlaceTitle, type DrinkBrandPlaceKind } from "@/lib/drinkBrandPlaceLanding";
import { drinkBrandPlaceJsonLd, loadDrinkBrandPlaceLanding, loadDrinkBrandPlaceLandings } from "@/lib/drinkBrandPlaceLanding.server";
import { loadMapSelectableVenueIds } from "@/lib/mapEagerVenueIndex.server";
import { getCity } from "@/lib/cities";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { stationListedPints, stationPintAnswer } from "@/lib/stationListedPints.server";
import { stationFromSlug } from "@/lib/stationPages";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { streetRoundFor } from "@/lib/streetRound.server";
import { streetRoundCopy } from "@/lib/streetRoundCopy";

import "@/components/drinks/drinkBrandDirectory.css";
import "@/components/listing/listing.css";

export type DrinkBrandPlaceParams = { params: Promise<{ slug: string; brand: string }> };

export async function drinkBrandPlaceStaticParams(kind: DrinkBrandPlaceKind) {
  return (await loadDrinkBrandPlaceLandings(kind)).map(({ placeSlug, brandSlug }) => ({ slug: placeSlug, brand: brandSlug }));
}

export async function drinkBrandPlaceMetadata(kind: DrinkBrandPlaceKind, { params }: DrinkBrandPlaceParams): Promise<Metadata> {
  const { slug, brand } = await params;
  const landing = await loadDrinkBrandPlaceLanding(kind, slug, brand);
  if (!landing) return { title: "Drink", robots: { index: false, follow: false } };
  const title = checkedTitle(drinkBrandPlaceTitle(landing), landing.rows.map((row) => row.observedAt));
  const description = areaPintDescription(landing);
  const canonical = drinkBrandPlaceRoute(landing);
  const round = await streetRoundFor(landing);
  const copy = round && streetRoundCopy(round);
  const preview = copy
    ? { title: copy.title, description: `${copy.totals} Prices listed ${copy.period}.` }
    : { title, description };
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: { ...preview, type: "website", url: canonical },
    twitter: { ...preview, card: "summary_large_image" },
  };
}

async function stationComparison(slug: string, brandPrice: number) {
  const station = stationFromSlug(slug);
  if (!station) return null;
  const [venues, index] = await Promise.all([loadPintPriceLandingVenuesOrThrow(), readCityVenueIndex(getCity("london"))]);
  const [first] = await stationListedPints(station, venues, index);
  // A narrower beer list can include a pub without a comparable overall price.
  if (!first || first.price > brandPrice) return null;
  const { cheapest, stale } = stationPintAnswer(station, first);
  return cheapest && { answer: cheapest, stale };
}

/** The borough-by-beer and station-by-beer page: prerendered, one copy for every visitor. */
export default async function DrinkBrandPlacePage({ kind, params }: DrinkBrandPlaceParams & { kind: DrinkBrandPlaceKind }) {
  const { slug, brand } = await params;
  const landing = await loadDrinkBrandPlaceLanding(kind, slug, brand);
  if (!landing) notFound();
  const [mapSelectableVenueIds, round, overall] = await Promise.all([
    loadMapSelectableVenueIds(),
    streetRoundFor(landing),
    kind === "station" ? stationComparison(slug, landing.rows[0].priceGbp) : null,
  ]);
  const faq = areaPintFaq(landing);
  if (overall) faq.push({ question: `What is the cheapest pint near ${landing.areaName}?`, answer: overall.answer.text });
  return (
    <main id="main" className="drinkBrandAreaLanding listingShell" data-pub-guide="">
      <GuidePubClicks />
      <JsonLd data={drinkBrandPlaceJsonLd(landing, faq)} />
      <SiteNav />
      <DrinkBrandPlaceLandingContent landing={landing} mapSelectableVenueIds={mapSelectableVenueIds} round={round} overall={overall} />
    </main>
  );
}
