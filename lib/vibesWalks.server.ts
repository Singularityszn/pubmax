import "server-only";

import { mapVenueListPriceEvidence } from "@/lib/mapVenueListPrice";
import { pubStreetWalkKm } from "@/lib/pubWalkPairs.server";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { isVerifiedClosedCuratedVenue } from "@/lib/verifiedClosedPubs";
import type { VibesWalk } from "@/lib/vibesWalks";
import { walkMinutesFromKm } from "@/lib/walkMinutes";

type WalkPick = Pick<VibesWalk, "id" | "tab" | "name" | "area"> & { venueIds: string[]; underGbp?: number };

const LEMON_TREE = "venue-11iolkd";
const COAL_HOLE = "venue-dbukrn";
const LYCEUM_TAVERN = "venue-q9lryg";
const COACH_AND_HORSES = "venue-phqazo";

const PICKS: readonly WalkPick[] = [
  { id: "strand", tab: "A walk", name: "The Strand stroll", area: "Covent Garden", venueIds: [LEMON_TREE, COAL_HOLE, LYCEUM_TAVERN] },
  { id: "under-six", tab: "Under £6", name: "Under £6", area: "Soho to the Strand", venueIds: [COACH_AND_HORSES, LEMON_TREE, LYCEUM_TAVERN], underGbp: 6 },
  { id: "one-pub", tab: "One pub", name: "Just one stop", area: "Covent Garden", venueIds: [LEMON_TREE] },
];

function walkMinutes(venueIds: readonly string[]): number | null {
  let km = 0;
  for (const [index, id] of venueIds.entries()) {
    const previous = venueIds[index - 1];
    if (!previous) continue;
    const leg = pubStreetWalkKm(previous, id);
    if (leg === null) return null;
    km += leg;
  }
  return venueIds.length > 1 ? walkMinutesFromKm(km) : null;
}

/** A pick with a closed pub, no listed pint, or a price over its own promise is left out. */
async function loadWalk({ venueIds, underGbp, ...pick }: WalkPick): Promise<VibesWalk | null> {
  const stops: VibesWalk["stops"] = [];
  for (const venue of await Promise.all(venueIds.map((id) => getVenueDetail(id)))) {
    if (!venue || isVerifiedClosedCuratedVenue(venue.id)) return null;
    const priceGbp = mapVenueListPriceEvidence(venue, null, null, null)?.priceGbp;
    if (priceGbp === undefined || (underGbp !== undefined && priceGbp >= underGbp)) return null;
    stops.push({
      id: venue.id, name: venue.name, priceGbp, imageUrl: venue.imageUrl ?? null,
      drink: venue.cheapestPint?.trim() || null,
    });
  }
  return { ...pick, stops, walkMinutes: walkMinutes(venueIds) };
}

export async function loadVibesWalks(): Promise<VibesWalk[]> {
  try {
    return (await Promise.all(PICKS.map(loadWalk))).filter((walk) => walk !== null);
  } catch (error) {
    console.warn("[vibes] walks read failed:", error instanceof Error ? error.message : String(error));
    return [];
  }
}
