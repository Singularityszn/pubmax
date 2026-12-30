import "server-only";
import { PRICE_EXAMPLE_LIMIT } from "./priceExamples";
import { getBoroughSummaries } from "@/lib/boroughIndex.server";
import { cityLandingRoute, cityLandingTitle } from "@/lib/cityPintLanding";
import { loadCityPages } from "@/lib/cityPintLanding.server";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { PRODUCTION_SITE_ORIGIN as site } from "@/lib/siteUrlConfig.mjs";

// Only a general comparison can use a national list. Keep local, named and budget requests intact.
export function asksForPintGuides(query: string) {
  const question = query.trim().replace(/\s+/g, " ").replace(/[?!.]+$/, "")
    .replace(/^(?:where (?:is|are|can (?:i|we) (?:find|get))|(?:show|find)(?: me)?) /i, "");
  return /^(?:the )?cheap(?:est)? (?:beer )?pints?(?: of beer)?(?: (?:in|across) (?:the )?(?:uk|united kingdom))?$/i.test(question);
}

function listing(id: string, pub: string, drink: string | null, priceGbp: number, observedAt: string | null) {
  return { pub, drink, measure: "pint", priceGbp, observedAt, url: site + "/pubs/" + encodeURIComponent(id) };
}

export async function pintGuides() {
  const [boroughs, cities] = await Promise.all([getBoroughSummaries(), loadCityPages()]);
  const london = boroughs.flatMap(({ cheapestPint, name }) => {
    if (!cheapestPint) return [];
    const { venueId, venueName, evidence } = cheapestPint;
    return [{ ...listing(venueId, venueName, evidence.drinkLabel, evidence.priceGbp, evidence.observedAt), borough: name }];
  });
  const guides = [...cities.values()].map(({ city }) => ({
    page: { id: "pint-guide:" + city.citySlug, title: cityLandingTitle(city), url: site + cityLandingRoute(city.citySlug) },
    scope: "Examples of the lowest listed pints " + city.placePhrase + " in the published guide.",
    pints: city.rows.slice(0, PRICE_EXAMPLE_LIMIT).map(row => listing(row.venueId, row.venueName, row.pintName ? formatDrinkTagName(row.pintName) : null,
      row.priceGbp, row.observedAt ?? null)),
  }));
  if (london.length) guides.push({
    page: { id: "pint-guide:london", title: "Cheapest pints in London by borough", url: site + "/borough" },
    scope: "Examples of the lowest listed pints across London borough guides.",
    pints: london.sort((a, b) => a.priceGbp - b.priceGbp).slice(0, PRICE_EXAMPLE_LIMIT),
  });
  return guides.sort((a, b) => a.pints[0]!.priceGbp - b.pints[0]!.priceGbp || a.page.title.localeCompare(b.page.title));
}
