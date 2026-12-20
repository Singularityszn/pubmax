import { isComparablePintServing } from "@/lib/comparablePint.mjs";
import { priceBucket } from "@/lib/communityPrice";
import { priceBandAreaForVenue } from "@/lib/priceBand";
import { hasPintPriceSemantics, type Venue } from "@/lib/venues";
import { venueBundlePrices, venuePriceLane, venuePriceLaneObservedGbp, venueSourcedPrice } from "@/lib/venuePriceLane";
import type { VenueSignal } from "@/lib/venueSignal";

/**
 * The two price reads a pin makes, from one stack, split at one point.
 *
 * `price` feeds the colour band: contributor price wins; then slim-index
 * cheapestPrice; then an honest demo seed price so city packs with null
 * cheapestPrice still colour pins. Demo never merges into venue.cheapestPrice
 * (mergeVenueDrops ignores it).
 *
 * `sourcedPrice` is the price the pin is allowed to SAY, as opposed to the
 * band it is allowed to PAINT. Same stack, minus the demo seed: a seeded
 * figure may tint a pin (a colour band is a hint, and the seed exists so a
 * city pack with null cheapestPrice still reads as a map) but printing
 * "£5.40" over a pub is a claim about that pub, and we have no observation
 * behind it. So the seed lane stops here, deliberately.
 *
 * The sayable lane follows hasPintPriceSemantics, which preserves recorded
 * legacy bar pints. A curated venue's item anchor would read as a pint if
 * printed bare. Anchors stay labelled and dated on the venue sheet, while
 * their type-relative band still paints. The shared price contract lives in
 * docs/rules/lib-venues-areas-listings-and-nights.md.
 *
 * `latestContributorPrice` holds a community figure only through `mapPintOf`
 * (lib/communityPrice.ts): a corroborated price, or the freshest account
 * report at a pub with only an estimate. Other uncorroborated reports never
 * reach it.
 */
export function pinPriceStack(
  venue: Venue,
  signals: VenueSignal | undefined,
  favoritePint: string | null,
  beerPrice: number | null,
): { price: number | null; sourcedPrice: number | null } {
  if (favoritePint) return { price: beerPrice, sourcedPrice: beerPrice };
  const lane = venuePriceLane(venue, signals?.latestContributorPrice, venueSourcedPrice(venue), venueBundlePrices(venue));
  const selected = lane && (lane.lane === "listed" || lane.lane === "sourced" || lane.lane === "contributor")
    ? venuePriceLaneObservedGbp(lane) : null;
  const bandPrice = selected ?? signals?.latestContributorPrice ?? venue.cheapestPrice ?? null;
  return {
    price: bandPrice ?? signals?.latestDemoPrice ?? null,
    sourcedPrice: hasPintPriceSemantics(venue) && (lane?.lane !== "baseline" || isComparablePintServing(venue))
      ? bandPrice : null,
  };
}

/**
 * The colour bucket a pub's pin wears on the resting pint map: 0 cheap,
 * 1 average, 2 expensive, 3 no price. The price band chips filter by it, so a
 * chip keeps exactly the pins of its colour.
 */
export function pintPinBucket(venue: Venue, signals: VenueSignal | undefined): number {
  return venue.priceBand ?? priceBucket(pinPriceStack(venue, signals, null, null).price, priceBandAreaForVenue(venue.id));
}
