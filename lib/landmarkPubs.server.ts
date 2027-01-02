import "server-only";

import { cheapestAnswer } from "@/lib/answerFirst";
import { getCity } from "@/lib/cities";
import type { Landmark } from "@/lib/landmarks";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { priceConfidence } from "@/lib/priceConfidence";
import { stationListedPints } from "@/lib/stationListedPints.server";
import { readCityVenueIndex } from "@/lib/venueIndex";

const RADII_METRES = [1000, 2000, 3000] as const;
/** Fewer pubs than this compare nothing, so the guide looks further out. */
const ENOUGH_PUBS = 3;
const SHOWN_PUBS = 20;

/** A landmark's name inside a sentence, where the name alone does not read. */
const PLACE_NAMES: Readonly<Record<string, string>> = {
  "british-museum": "the British Museum",
  barbican: "the Barbican Centre",
  "royal-albert-hall": "the Royal Albert Hall",
  "natural-history-museum": "the Natural History Museum",
  "tower-of-london": "the Tower of London",
  monument: "the Monument",
  "the-shard": "the Shard",
  "london-eye": "the London Eye",
  gherkin: "the Gherkin",
  "trafalgar-square": "Trafalgar Square",
  "the-o2": "the O2 Arena",
  "old-royal-naval-college": "the Old Royal Naval College",
};

function landmarkPlaceName(landmark: Pick<Landmark, "id" | "name">): string {
  return PLACE_NAMES[landmark.id] ?? landmark.name;
}

/** The pubs with a listed pint around a landmark, nearest first, and the cheapest of them as a sentence. */
export async function landmarkPubs(landmark: Landmark) {
  const [details, index] = await Promise.all([
    loadPintPriceLandingVenuesOrThrow(), readCityVenueIndex(getCity("london")),
  ]);
  const [lng, lat] = landmark.coordinates;
  // The id, not the name: Monument and Covent Garden are stations too, and a
  // station's name would bring that station's walking distances.
  const point = { name: landmark.id, lat, lng };
  let radius: number = RADII_METRES[0];
  let found: Awaited<ReturnType<typeof stationListedPints>> = [];
  for (radius of RADII_METRES) {
    found = await stationListedPints(point, details, index, radius);
    if (found.length >= ENOUGH_PUBS) break;
  }
  const now = Date.now();
  const isStale = (observedAt: string | null | undefined) =>
    !observedAt || priceConfidence({ priceObservedAt: Date.parse(observedAt) }, now).state === "stale";
  // The rows arrive cheapest first. An old price never leads while a newer one exists.
  const lead = found.find(({ evidence }) => !isStale(evidence?.observedAt)) ?? found[0];
  const place = landmarkPlaceName(landmark);
  const km = radius / 1000;
  const cheapest = lead ? cheapestAnswer(`pint within ${km} km of ${place}`, {
    priceGbp: lead.price,
    venueName: lead.venue.name,
    drink: lead.evidence?.drinkLabel,
    observedAt: lead.evidence?.observedAt,
  }) : null;
  return {
    place,
    km,
    total: found.length,
    pubs: found.toSorted((a, b) => a.distanceMetres - b.distanceMetres).slice(0, SHOWN_PUBS),
    lead: lead ? { price: lead.price, venueId: lead.venue.id, stale: isStale(lead.evidence?.observedAt) } : null,
    cheapest,
  };
}
