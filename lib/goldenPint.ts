// THE PINTS PEOPLE PRICED TODAY, FOR TODAY'S GOLDEN PINT.
//
// The city's pack (lib/cheapestPintScope.ts) is a published list, so it cannot
// hold a price a drinker logged an hour ago. These rows carry that price to the
// card. A drinker's figure counts only once a second drinker or the server has
// confirmed it, so one person's own log can never take the crown.

import type { CheapestPintRow, LivePints } from "@/lib/cheapestPintScope";
import { londonDayKey } from "@/lib/londonHour";
import { PINT_TRUST_PIN_PAINT, type PintTrustState } from "@/lib/pintTrust";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";

type GoldenPintSignal = {
  latestContributorPrice: number | null;
  latestContributorAt?: number | null;
  pintTrust?: PintTrustState;
  communityCorroborated?: boolean;
};

export type GoldenPintSignals = ReadonlyMap<string, GoldenPintSignal>;

/** A community figure answers for itself. Otherwise the Pint Drop lane's trust does. */
function trustedToday(signal: GoldenPintSignal, today: string): boolean {
  const at = signal.latestContributorAt;
  if (typeof at !== "number" || londonDayKey(at) !== today) return false;
  if (signal.communityCorroborated !== undefined) return signal.communityCorroborated;
  return signal.pintTrust !== undefined && PINT_TRUST_PIN_PAINT[signal.pintTrust] === "authority";
}

/**
 * Every confirmed pint a drinker priced on `today`, the London calendar day,
 * at a pub the public rankings admit (`isPublicRankablePub`, the pack's rule).
 * A pub the map holds becomes a row with the figure its pin prints, because a
 * confirmed figure outranks every other price a pub holds
 * (lib/venuePriceLane.ts). A pub the map does not hold is `unplaced`: the card
 * finds it in the pack, or else lets no dearer pint take the crown.
 */
export function livePintsToday(venues: readonly Venue[], signals: GoldenPintSignals, today: string): LivePints {
  const rows: CheapestPintRow[] = [];
  const placed = new Set<string>();
  for (const venue of venues) {
    const signal = signals.get(venue.id);
    if (!signal) continue;
    placed.add(venue.id);
    const priceGbp = signal.latestContributorPrice;
    if (!isPublicRankablePub(venue) || priceGbp === null || !(priceGbp > 0) || !trustedToday(signal, today)) continue;
    rows.push({
      id: venue.id,
      name: venue.name,
      area: venue.locality || venue.primaryBorough || "",
      priceGbp,
      on: today,
      at: [venue.latitude, venue.longitude],
    });
  }
  const unplaced: { id: string; priceGbp: number }[] = [];
  for (const [id, signal] of signals) {
    const priceGbp = signal.latestContributorPrice;
    if (placed.has(id) || priceGbp === null || !(priceGbp > 0) || !trustedToday(signal, today)) continue;
    unplaced.push({ id, priceGbp });
  }
  return { rows, unplaced };
}
