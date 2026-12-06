import { laneEvidenceFor } from "@/lib/cheaperNearby";
import { londonDayKey } from "@/lib/londonHour";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { PINT_TRUST_PIN_PAINT, type PintTrustState } from "@/lib/pintTrust";
import { isPubVenue } from "@/lib/venueKindFilters";
import { venueBundlePrices, venuePriceLane, venuePriceLaneObservedGbp, venueSourcedPrice } from "@/lib/venuePriceLane";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

type GoldenPintSignal = {
  latestContributorPrice: number | null;
  latestContributorAt?: number | null;
  pintTrust?: PintTrustState;
  communityCorroborated?: boolean;
};

export type GoldenPintSignals = ReadonlyMap<string, GoldenPintSignal>;

export type MapBestPintInput = {
  /** The drink lens's figures, or null on the pint lane. */
  lensPrices: ReadonlyMap<string, MapLensPrice> | null;
  signals: GoldenPintSignals;
  zoneIndex: ZonePintIndex | null;
  favoriteBeerId: string | null;
};

/** The map's one cheapest figure. `golden` when it is today's Golden Pint. */
export type MapBestPint = {
  venueId: string;
  name: string;
  area: string;
  priceGbp: number;
  golden: boolean;
};

function dayOf(at: string | number | null | undefined): string | null {
  if (at === null || at === undefined) return null;
  if (typeof at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(at)) return at;
  const ms = typeof at === "number" ? at : Date.parse(at);
  return Number.isFinite(ms) ? londonDayKey(ms) : null;
}

/** A community figure answers for itself. Otherwise the Pint Drop lane's trust does. */
function contributorTrusted(signal: GoldenPintSignal | undefined): boolean {
  if (!signal) return false;
  if (signal.communityCorroborated !== undefined) return signal.communityCorroborated;
  return signal.pintTrust !== undefined && PINT_TRUST_PIN_PAINT[signal.pintTrust] === "authority";
}

/**
 * The figure a pin prints, when it was priced on today's London calendar day.
 * A drinker's figure counts only once a second drinker or the server confirmed
 * it, so one person's own log can never take the crown.
 */
function todayFigureFor(input: MapBestPintInput, now: Date): (venue: Venue) => number | null {
  const today = londonDayKey(now);
  const { lensPrices, signals, zoneIndex } = input;
  return (venue) => {
    if (lensPrices) {
      const price = lensPrices.get(venue.id);
      if (!price || price.category === null) return null;
      return dayOf(price.source === "community" ? price.submittedAt : price.observedAt) === today ? price.priceGbp : null;
    }
    const signal = signals.get(venue.id);
    const lane = venuePriceLane(venue, signal?.latestContributorPrice, venueSourcedPrice(venue), venueBundlePrices(venue, zoneIndex));
    if (!lane) return null;
    let at: string | number | null | undefined;
    switch (lane.lane) {
      case "contributor":
        if (!contributorTrusted(signal)) return null;
        at = signal?.latestContributorAt;
        break;
      case "listed":
        at = lane.listed.observedAt;
        break;
      case "sourced":
        at = lane.sourcedPrice.observedAt;
        break;
      case "baseline":
        at = lane.observedOn ?? lane.listedIndex?.observedOn;
        break;
      default:
        return null;
    }
    return dayOf(at) === today ? venuePriceLaneObservedGbp(lane) : null;
  };
}

/**
 * The bottom card's pub: today's Golden Pint when any pub on the map has a
 * price for the map's drink dated today, else the cheapest dated figure a pin
 * prints. A favourite pint is never crowned. Null when no pub has a figure.
 */
export function mapBestPint(
  venues: readonly Venue[],
  input: MapBestPintInput,
  now: Date = new Date(),
): MapBestPint | null {
  const evidenceFor = laneEvidenceFor(input.lensPrices, input.signals, input.zoneIndex, input.favoriteBeerId);
  const todayFor = input.favoriteBeerId ? null : todayFigureFor(input, now);
  let golden: { venue: Venue; priceGbp: number } | null = null;
  let cheapest: { venue: Venue; priceGbp: number } | null = null;
  for (const venue of venues) {
    if (!isPubVenue(venue)) continue;
    const figure = evidenceFor(venue)?.priceGbp;
    if (figure === undefined || !(figure > 0)) continue;
    if (!cheapest || figure < cheapest.priceGbp) cheapest = { venue, priceGbp: figure };
    const today = todayFor?.(venue);
    if (today === figure && (!golden || figure < golden.priceGbp)) golden = { venue, priceGbp: figure };
  }
  const pick = golden ?? cheapest;
  if (!pick) return null;
  return {
    venueId: pick.venue.id,
    name: pick.venue.name,
    area: pick.venue.locality || pick.venue.primaryBorough || "",
    priceGbp: pick.priceGbp,
    golden: golden !== null,
  };
}
