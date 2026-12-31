import type { CityPintLanding } from "@/lib/cityPintLanding";
import { currencyForVenueId, type PriceCurrency } from "@/lib/formatGbp";
import type { PlacesCityGuide } from "@/lib/places";
import { formatPrice } from "@/lib/venues";

/** A place needs this many priced pubs to be named cheapest or dearest: fewer, and one chain sets the average. */
const RANKED_PLACE_PUBS = 20;

type PlaceAverage = { name: string; average: number; pubs: number; currency: PriceCurrency };

function placeAverages(landings: readonly CityPintLanding[]): PlaceAverage[] {
  return landings.flatMap(({ areaName, averageGbp, totalPricedVenues, rows }) => averageGbp === null ? [] : [{
    name: areaName, average: averageGbp, pubs: totalPricedVenues, currency: currencyForVenueId(rows[0].venueId),
  }]);
}

/** The guide row's figures: one place, one currency. */
export function placeGuideLine({ averageGbp, rows, totalPricedVenues }: CityPintLanding): string {
  const currency = currencyForVenueId(rows[0].venueId);
  const from = `from ${formatPrice(rows[0].priceGbp, currency)}`;
  const pubs = `${totalPricedVenues} ${totalPricedVenues === 1 ? "pub" : "pubs"}`;
  return averageGbp === null ? `Pints ${from}, ${pubs}` : `${formatPrice(averageGbp, currency)} average, ${from}, ${pubs}`;
}

/**
 * How much a pint costs across the guides. Each pub counts once. Pounds and
 * euros never share a figure, and London has its own index.
 */
export function ukPintAnswer(landings: readonly CityPintLanding[]): string[] {
  const places = placeAverages(landings);
  const uk = places.filter(({ currency }) => currency === "GBP").sort((a, b) => a.average - b.average || a.name.localeCompare(b.name));
  const ranked = uk.filter((place) => place.pubs >= RANKED_PLACE_PUBS);
  const cheapest = ranked[0];
  const dearest = ranked.at(-1);
  if (!cheapest || !dearest || cheapest === dearest) return [];
  const pubs = uk.reduce((sum, place) => sum + place.pubs, 0);
  const average = uk.reduce((sum, place) => sum + place.average * place.pubs, 0) / pubs;
  return [
    `Outside London, a pint costs ${formatPrice(average)} on average. That covers ${pubs.toLocaleString("en-GB")} pubs in ${uk.length} UK cities and towns, counting the cheapest listed pint at each pub.`,
    `${cheapest.name} is the cheapest city for a pint, at ${formatPrice(cheapest.average)} on average. ${dearest.name} is the dearest, at ${formatPrice(dearest.average)}. We rank places where at least ${RANKED_PLACE_PUBS} pubs list a price.`,
    ...places.filter(({ currency }) => currency === "EUR").map(({ name, average: euros, pubs: count }) =>
      `In ${name}, a pint costs ${formatPrice(euros, "EUR")} on average across ${count} pubs.`),
  ];
}

export function placesGuide(landing: CityPintLanding, href: PlacesCityGuide["href"]): PlacesCityGuide {
  return { href, name: landing.areaName, line: placeGuideLine(landing) };
}
