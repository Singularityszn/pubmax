import "server-only";

import { cheapestAnswer } from "@/lib/answerFirst";
import { getCity } from "@/lib/cities";
import type { Landmark } from "@/lib/landmarks";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { priceConfidence } from "@/lib/priceConfidence";
import { newestReadDate } from "@/lib/sitemapLastModified";
import { stationListedPints } from "@/lib/stationListedPints.server";
import { readCityVenueIndex } from "@/lib/venueIndex";
import type { Venue } from "@/lib/venues";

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

/**
 * The pubs with a listed pint around a landmark, nearest first, and the cheapest of them as a sentence.
 * A caller that reads every landmark passes venues it has already merged once with `stationPintVenues`.
 */
export async function landmarkPubs(landmark: Landmark, merged?: readonly Venue[]) {
  const [details, index] = merged ? [merged, null] : await Promise.all([
    loadPintPriceLandingVenuesOrThrow(), readCityVenueIndex(getCity("london")),
  ]);
  const [lng, lat] = landmark.coordinates;
  // The id, not the name: Monument and Covent Garden are stations too, and a
  // station's name would bring that station's walking distances.
  const point = { name: landmark.id, lat, lng };
  let radius: number = RADII_METRES[0];
  let found: Awaited<ReturnType<typeof stationListedPints>> = [];
  const now = Date.now();
  // The page names its nearest and its cheapest pub as facts, so a pub with only an old price is left out of both.
  const isCurrent = ({ evidence }: (typeof found)[number]) =>
    Boolean(evidence?.observedAt) && priceConfidence({ priceObservedAt: Date.parse(evidence!.observedAt!) }, now).state !== "stale";
  for (radius of RADII_METRES) {
    found = (await stationListedPints(point, details, index, radius)).filter(isCurrent);
    if (found.length >= ENOUGH_PUBS) break;
  }
  const lead = found[0];
  const shown = found.toSorted((a, b) => a.distanceMetres - b.distanceMetres).slice(0, SHOWN_PUBS);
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
    pubs: shown,
    lead: lead ? { price: lead.price, venueId: lead.venue.id } : null,
    newestRead: newestReadDate([...shown, lead].map((pub) => pub?.evidence?.observedAt), now),
    cheapest,
  };
}
