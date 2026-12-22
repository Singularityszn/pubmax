import { isComparablePintServing } from "@/lib/comparablePint.mjs";
import { priceBucket } from "@/lib/communityPrice";
import { priceBandAreaForVenue } from "@/lib/priceBand";
import { hasPintPriceSemantics, type Venue } from "@/lib/venues";
import { venueBundlePrices, venuePriceLane, venuePriceLaneObservedGbp, venueSourcedPrice } from "@/lib/venuePriceLane";
import type { VenueSignal } from "@/lib/venueSignal";

/**
 * `price` feeds the colour band. `sourcedPrice` supplies the displayed
 * figure and the route's pint subtotal. A demo seed or a baseline for a
 * different serving can colour a pin but cannot supply a pint price.
 * Demo prices stay separate from venue.cheapestPrice.
 *
 * `hasPintPriceSemantics` preserves recorded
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

/** The pubs with the pint price of their pin, for a row that prints a pub without its signals. */
export function withPinPrices(venues: Venue[], signals: ReadonlyMap<string, VenueSignal>): Venue[] {
  if (![...signals.values()].some((signal) => signal.latestContributorPrice)) return venues;
  return venues.map((venue) => {
    const signal = signals.get(venue.id);
    const pint = signal?.latestContributorPrice ? pinPriceStack(venue, signal, null, null).sourcedPrice : null;
    return pint === null || pint === venue.latestContributorPrice ? venue : { ...venue, latestContributorPrice: pint };
  });
}

/**
 * The colour bucket a pub's pin wears on the resting pint map: 0 cheap,
 * 1 average, 2 expensive, 3 no price. The price band chips filter by it, so a
 * chip keeps exactly the pins of its colour.
 */
export function pintPinBucket(venue: Venue, signals: VenueSignal | undefined): number {
  return venue.priceBand ?? priceBucket(pinPriceStack(venue, signals, null, null).price, priceBandAreaForVenue(venue.id, venue));
}
