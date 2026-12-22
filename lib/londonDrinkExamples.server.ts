import "server-only";

import { canonicalBorough } from "@/lib/boroughs";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";
import { formatPence } from "@/lib/formatGbp";
import { isPublicHttpUrl } from "@/lib/harvest/sourcePolicy";
import type { ListedPourObservation } from "@/lib/landingNonBeerEligibility";
import type { MapListedIndex } from "@/lib/nonBeerListedRead";
import { loadPintPriceLandingVenues } from "@/lib/pintPriceLandingDataset.server";
import { priceConfidence } from "@/lib/priceConfidence";
import { pubDrinkAnchor } from "@/lib/pubDrinkAnchor.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import index from "@/public/data/london-nonbeer-listed.json";

type Offers = Record<string, ListedPourObservation | ListedPourObservation[]>;
export type LondonDrinkExample = Pick<ListedPourObservation, "pricePence" | "drink" | "servingSize" | "observedAt"> & {
  label: string; venueId: string; pub: string; borough: string; href: string;
};

function order(label: string, offers: Offers, serving: string, matches: (name: string) => boolean) {
  const candidates = Object.entries(offers)
    .flatMap(([venueId, offer]) => {
      const [row, duplicate] = (Array.isArray(offer) ? offer : [offer])
        .filter((row) => row.servingSize === serving && matches(row.drink));
      // A soft drink may have several prices at one pub. Skip ambiguous servings.
      if (!row || duplicate) return [];
      if (!Number.isSafeInteger(row.pricePence) || row.pricePence <= 0 || !isPublicHttpUrl(row.sourceUrl)) return [];
      return [{ venueId, row }];
    })
    .sort((a, b) => a.row.pricePence - b.row.pricePence || a.venueId.localeCompare(b.venueId));
  return { label, offers, candidates };
}

const { prices, teaPots = {} }: { prices: MapListedIndex; teaPots?: Offers } = index;
const orders = [
  order("Tea", teaPots, "Pot", (name) => /^tea$/i.test(name)),
  order("Coffee", prices.coffee, "Cup", (name) => /^flat white$/i.test(name)),
  order("Soft drink", prices.softDrinks ?? {}, "330ml", (name) => /^diet coke$/i.test(name)),
  order("Wine", prices.wine, "125ml", (name) => drinkSubtypeFromText(name, "wine")?.id === "wine-white"),
  order("Cocktail", prices.cocktail, "Single drink", (name) => /^aperol spritz$/i.test(name)),
  order("Alcohol-free", prices.af, "330ml", (name) => /\b0[.,]0%?$/.test(name)),
];

export async function loadLondonDrinkExamples(now = Date.now()): Promise<LondonDrinkExample[]> {
  const [pubs, aliases] = await Promise.all([loadPintPriceLandingVenues(), loadVenueAliasResolver({ joined: false })]);
  if (index.version !== 2 || aliases.status !== "ready") return [];
  const venues = new Map(pubs.map((pub) => [pub.id, pub]));
  const examples: LondonDrinkExample[] = [];
  for (const { label, offers, candidates } of orders) {
    for (const { venueId, row } of candidates) {
      const pub = venues.get(venueId);
      if (!pub || !isPublicRankablePub(pub) || isVerifiedClosedVenue(venueId)) continue;
      const borough = canonicalBorough(pub);
      // The map pack has one price per stored id. Avoid choosing between two records for the same pub.
      if (!borough || aliases.canonical(venueId) !== venueId || aliases.retired(venueId) ||
          aliases.storedIds(venueId).some((id) => id !== venueId && offers[id])) continue;
      const priceObservedAt = pintObservationTime(row.observedAt, now);
      if (priceObservedAt === null || priceConfidence({ priceObservedAt }, now).state === "stale") continue;
      const { pricePence, drink, servingSize, observedAt } = row;
      const href = `/pubs/${encodeURIComponent(venueId)}#${pubDrinkAnchor(drink, servingSize, formatPence(pricePence))}`;
      examples.push({ label, venueId, pub: pub.name, borough, pricePence, drink, servingSize, observedAt, href });
      break;
    }
  }
  return examples;
}
