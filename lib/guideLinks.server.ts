import "server-only";

import { readBuildPack } from "@/lib/buildPack.server";
import type { CityId } from "@/lib/cities";
import { loadCityPages } from "@/lib/cityPintLanding.server";
import { loadDrinkBrandLandings } from "@/lib/drinkBrandLanding.server";
import { loadDrinkCategoryLandings } from "@/lib/drinkCategoryLanding.server";
import { PRICED_LANDING_PUBLICATION_FLOORS } from "@/lib/pricedLanding";
import { REGIONAL_PRICE_WINDOW_DAYS, regionalWindowFirstDay } from "@/lib/regionalPriceWindow";
import { loadRegionalPubPints } from "@/lib/regionalPubPints.server";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

/** Alcohol-free drinks the night guide names. Each stands only while the pub's own menu lists it. */
export const GUIDE_ZERO_DRINKS = {
  dukeOfEdinburgh: { id: "venue-6yj07d", drink: "Guinness 0.0", source: "https://dukeofedinburghpub.com/drinks-menu/" },
  bodhran: { id: "venue-1belpvq", drink: "Peroni 0.0", source: "https://www.thebodhranpub.com/drinks-menu" },
} as const;

type GuideRegion = {
  city: CityId;
  displayName: string;
  /** Null when the city pages could not be read. */
  hasPage: boolean | null;
  pubs: { id: string; name: string; observedOn: string }[];
};

type GuideLinks = {
  drinks: { slug: string; brandLabel: string }[];
  /** London pages for a drink that is not a pint. */
  otherDrinks: { slug: string; label: string }[];
  regions: GuideRegion[];
  /** The pubs of `GUIDE_ZERO_DRINKS` whose menu lists the drink. */
  zeroDrinkPubs: string[];
};

async function readGuideLinks(): Promise<GuideLinks> {
  const [drinks, otherDrinks, regions, cityPages, zeroDrinkPubs] = await Promise.all([
    loadDrinkBrandLandings(),
    loadDrinkCategoryLandings(),
    loadRegionalPubPints(),
    loadCityPages().catch(() => null),
    Promise.all(Object.values(GUIDE_ZERO_DRINKS).map(async ({ id, drink, source }) => {
      const read = await ukPriceBundleRowsFor(id);
      return read.status === "ready" && authoritativeBundleRows(read.rows).some((row) =>
        row.venueId === id && row.category === "alcohol-free" && row.standing === "listed" &&
        row.drinkLabel === drink && row.sourceUrl === source) ? [id] : [];
    })),
  ]);
  return {
    drinks: drinks.map(({ slug, brandLabel }) => ({ slug, brandLabel })),
    otherDrinks: otherDrinks.map(({ page }) => ({ slug: page.slug, label: page.label })),
    regions: (regions ?? []).map(({ city, displayName, pubs }) => ({
      city, displayName, hasPage: cityPages && cityPages.has(city),
      pubs: pubs.map(({ id, name, observedOn }) => ({ id, name, observedOn })),
    })),
    zeroDrinkPubs: zeroDrinkPubs.flat(),
  };
}

/** What the Discover build ships. An incomplete read fails the build. */
export async function buildGuidePack(): Promise<GuideLinks> {
  const links = await readGuideLinks();
  if (!links.drinks.length || !links.regions.length || links.regions.some(({ hasPage }) => hasPage === null)) {
    throw new Error("guide links: a price read is incomplete");
  }
  return links;
}

let shipped: Promise<GuideLinks | null> | undefined;

/** The links /guides prints. The deploy ships them, because finding them reads every UK price. */
export async function loadGuideLinks(now: number): Promise<GuideLinks> {
  const links = await (shipped ??= readBuildPack<GuideLinks>("guide_links")) ?? await readGuideLinks();
  const firstDay = regionalWindowFirstDay(now, REGIONAL_PRICE_WINDOW_DAYS);
  return {
    ...links,
    regions: links.regions.map((region) => {
      const open = region.pubs.filter(({ id }) => !isVerifiedClosedVenue(id));
      const recent = open.filter(({ observedOn }) => observedOn >= firstDay);
      // The city page applies the same window, so it goes when too few recent prices are left.
      const hasPage = region.hasPage && recent.length >= PRICED_LANDING_PUBLICATION_FLOORS.city;
      return {
        ...region,
        hasPage,
        // A city with no page of its own lists every pub, so each venue page stays linked.
        pubs: hasPage === false ? open : recent.slice(0, 3),
      };
    }),
  };
}
