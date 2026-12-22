import {
  canReplaceEstimate,
  drivesMap,
  mapPintOf,
  marksMapProvisionally,
  type CommunityPrice,
  type RecordedPriceFields,
} from "@/lib/communityPrice";
import { observationOrder } from "@/lib/priceObservationDate";
import { isUkBaseId } from "@/lib/ukBasePubs";
import type { VenueSignal } from "@/lib/venueSignal";
import type { ZonePintIndex } from "@/lib/zones";

// The one seam that turns a submitted price into a restamped map.
//
// PubMap already derives `venueSignals` from the Pint Drops layer and hands the
// SAME map to the pins (PubMapCanvas), the venue list, the route panel and the
// venue sheet. Folding community submissions in here means every one of those
// surfaces restamps from a single merge - the map canvas itself needs no change.
//
// Freshest-wins, never backwards: a community submission takes the price only
// when it is the newer observation, so a three-day-old logged price can't
// displace a Pint Drop from tonight. `hasPintDrops` is left exactly as it was -
// a logged price is not a Pint Drop, and it must not light the "has drops" halo
// or pass the has-drops filter.
//
// The figure comes from `mapPintOf` (lib/communityPrice.ts): a fresh
// corroborated price, or the freshest account report where the venue has only
// an estimate. The sheet, the receipt and Pal ask the same function.

/** The venue-signal fields this merge reads; usePintDrops supplies them all. */
export type PricedVenueSignal = VenueSignal;

function estimateReplacer(
  venues: readonly RecordedPriceFields[],
  zoneIndex?: Pick<ZonePintIndex, "recordedPintVenueIds"> | null,
): (venueId: string, signal: PricedVenueSignal | undefined) => boolean {
  let venueById: Map<string, RecordedPriceFields> | null = null;
  return (venueId, signal) => {
    venueById ??= new Map(venues.map((venue) => [venue.id, venue]));
    const venue = venueById.get(venueId);
    return venue !== undefined && canReplaceEstimate(venue, signal?.latestContributorPrice, zoneIndex);
  };
}

/**
 * Merge community-submitted prices into the venue-signal map used for pin
 * colour, list rows and the sheet. Pure: returns a NEW map, never mutates the
 * input. Returns the input untouched when there is nothing to merge - or when
 * nothing on offer has earned the map - so the common case allocates nothing.
 */
export function mergeCommunityPriceSignals<S extends PricedVenueSignal>(
  signals: Map<string, S>,
  communityPrices: Map<string, CommunityPrice>,
  venues: readonly RecordedPriceFields[] = [],
  zoneIndex?: Pick<ZonePintIndex, "recordedPintVenueIds"> | null,
): Map<string, S> {
  if (communityPrices.size === 0) return signals;
  const replacesEstimate = estimateReplacer(venues, zoneIndex);
  let merged: Map<string, S> | null = null;
  for (const [venueId, price] of communityPrices) {
    // Defence in depth. The normal caller already supplies its beer-only
    // projection, but this seam itself must reject every non-pint category so
    // a future caller cannot route a soft drink into pint colour or buckets.
    if (price.venueId !== venueId || price.drinkCategory !== "beer") continue;
    // What the map paints is the category's newest corroborated figure
    // (mapCandidateOf), not the freshest report - so a lone fresh disagreement
    // can neither repaint the map nor un-paint a corroborated price. The sheet
    // keeps showing the freshest row for itself, standing note and all.
    const existing = (merged ?? signals).get(venueId);
    const candidate = mapPintOf(price, () => replacesEstimate(venueId, existing));
    if (!candidate) {
      const report = isUkBaseId(venueId) ? mapPintOf(price, () => true) : null;
      if (!report) continue;
      merged ??= new Map(signals);
      merged.set(venueId, {
        ...(existing ?? ({ hasPintDrops: false, latestContributorPrice: null } as S)),
        accountPint: { priceGbp: report.priceGbp, at: report.submittedAt },
      });
      continue;
    }
    const dropAt = existing?.latestContributorAt;
    const observedAt = observationOrder(candidate.submittedAt);
    if (typeof dropAt === "number" && dropAt > observedAt) continue;
    merged ??= new Map(signals);
    merged.set(venueId, {
      ...(existing ?? ({ hasPintDrops: false, latestContributorPrice: null } as S)),
      latestContributorPrice: candidate.priceGbp,
      latestContributorAt: Number.isFinite(observedAt) ? observedAt : null,
      communityCorroborated: drivesMap(candidate),
    });
  }
  return merged ?? signals;
}

/** Shared empty result, so "nothing pending" is one stable identity. */
const NO_PROVISIONAL_VENUES: ReadonlySet<string> = new Set();

/**
 * Membership of a provisional id set, collapsed to one order-independent
 * string.
 *
 * The set's IDENTITY is load-bearing, not just its contents: it is threaded
 * into the UK base layer's publish callback, where a new Set identity
 * re-resolves the viewport and re-`setData`s every base pin. A combiner that
 * allocates per render would restream the whole base layer every time an
 * unrelated venue sheet loaded. Keying the memo on this string instead is what
 * makes "same members" mean "same object", with no ref read during render.
 *
 * NUL is the one separator no venue id can carry: every id is cleaned of
 * control characters (lib/communityPrice.ts) before it is stored or read back.
 */
export function provisionalVenueIdKey(venueIds: Iterable<string>): string {
  return [...venueIds].sort().join("\u0000");
}

/** The set a key stands for, sharing one identity for "nothing pending". */
export function provisionalVenueIdsFromKey(key: string): ReadonlySet<string> {
  return key === "" ? NO_PROVISIONAL_VENUES : new Set(key.split("\u0000"));
}

/**
 * The venues wearing a PROVISIONAL mark: at least one pint report
 * that has not yet earned the map.
 *
 * A SECOND, deliberately separate seam from the merge above, and the reason the
 * two are separate is the whole policy. The merge answers "what price does this
 * pin claim?" and stays gated; this answers "has anyone been here tonight?" and
 * is ungated, because a first submitter seeing zero map change is what killed
 * the contribution loop (captain decision 2026-07-26). Nothing here touches
 * `VenueSignal`, so no price, list row or cheapest bucket can move through it -
 * it produces ids, and the pin layer turns those into a badge and nothing else.
 *
 * Reads the SAME freshest-pint-per-venue map and estimate inputs the merge
 * reads, so a report the merge paints as the pin's price is never also marked.
 */
export function provisionalCommunityPriceVenueIds(
  communityPrices: Map<string, CommunityPrice>,
  signals: ReadonlyMap<string, PricedVenueSignal> = new Map(),
  venues: readonly RecordedPriceFields[] = [],
  zoneIndex?: Pick<ZonePintIndex, "recordedPintVenueIds"> | null,
): ReadonlySet<string> {
  if (communityPrices.size === 0) return NO_PROVISIONAL_VENUES;
  const replacesEstimate = estimateReplacer(venues, zoneIndex);
  let pending: Set<string> | null = null;
  for (const [venueId, price] of communityPrices) {
    if (!marksMapProvisionally(price, () => replacesEstimate(venueId, signals.get(venueId)))) continue;
    pending ??= new Set<string>();
    pending.add(venueId);
  }
  return pending ?? NO_PROVISIONAL_VENUES;
}
