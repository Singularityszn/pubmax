import "server-only";

import { canonicalBorough } from "@/lib/boroughs";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";
import { isPublicHttpUrl } from "@/lib/harvest/sourcePolicy";
import type { ListedPourObservation, NonBeerListedIndex } from "@/lib/landingNonBeerEligibility";
import { loadPintPriceLandingVenues } from "@/lib/pintPriceLandingDataset.server";
import { priceConfidence } from "@/lib/priceConfidence";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import index from "@/public/data/london-nonbeer-listed.json";

type Offers = Record<string, ListedPourObservation>;
type Example = Pick<ListedPourObservation, "pricePence" | "drink" | "servingSize"> & {
  label: string; venueId: string; pub: string; borough: string;
};

function order(label: string, offers: Offers, serving: string, matches: (name: string) => boolean) {
  const candidates = Object.entries(offers)
    .filter(([, row]) => row.servingSize === serving && matches(row.drink) &&
      Number.isSafeInteger(row.pricePence) && row.pricePence > 0 && isPublicHttpUrl(row.sourceUrl))
    .sort(([a, left], [b, right]) => left.pricePence - right.pricePence || a.localeCompare(b));
  return { label, offers, candidates };
}

const { prices, teaPots = {} }: { prices: NonBeerListedIndex; teaPots?: Offers } = index;
const orders = [
  order("Tea", teaPots, "Pot", (name) => /^tea$/i.test(name)),
  order("Coffee", prices.coffee, "Cup", (name) => /^flat white$/i.test(name)),
  order("Wine", prices.wine, "125ml", (name) => drinkSubtypeFromText(name, "wine")?.id === "wine-white"),
  order("Cocktail", prices.cocktail, "Single drink", (name) => /^aperol spritz$/i.test(name)),
  order("Alcohol-free", prices.af, "330ml", (name) => /\b0[.,]0%?$/.test(name)),
];

export async function loadLondonDrinkExamples(now = Date.now()): Promise<Example[]> {
  const [pubs, aliases] = await Promise.all([loadPintPriceLandingVenues(), loadVenueAliasResolver()]);
  if (index.version !== 2 || aliases.status !== "ready") return [];
  const venues = new Map(pubs.map((pub) => [pub.id, pub]));
  const examples: Example[] = [];
  for (const { label, offers, candidates } of orders) {
    for (const [venueId, row] of candidates) {
      const pub = venues.get(venueId);
      if (!pub || !isPublicRankablePub(pub) || isVerifiedClosedVenue(venueId)) continue;
      const borough = canonicalBorough(pub);
      // The map pack has one price per stored id. Avoid choosing between two records for the same pub.
      if (!borough || aliases.canonical(venueId) !== venueId || aliases.retired(venueId) ||
          aliases.storedIds(venueId).some((id) => id !== venueId && offers[id])) continue;
      const priceObservedAt = pintObservationTime(row.observedAt, now);
      if (priceObservedAt === null || priceConfidence({ priceObservedAt }, now).state === "stale") continue;
      const { pricePence, drink, servingSize } = row;
      examples.push({ label, venueId, pub: pub.name, borough, pricePence, drink, servingSize });
      break;
    }
  }
  return examples;
}
