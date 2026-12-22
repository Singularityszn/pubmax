// The ONE price precedence for a venue's price area, and the ONE place a
// surface asks whether a pub has a price at all.
//
// The overview tab renders at most one price claim, choosing between eight
// honest sources in a fixed order, and renders the first-drop nudge in the
// branch where none of them exist and the reads permit an absence claim.
// `lib/firstDropNudge.ts` used to restate
// that ordering by hand, so a fourth lane or a reorder in the component would
// silently stop matching the gate (#1413). Both now ask this module, so the
// nudge cannot stand over a recorded price or an unfinished read.

import { listedBeerPintRow } from "@/lib/beerPintServing";
import { listedPintIsAssumed } from "@/lib/menuServingLabel";
import type { VenueWithPriceUpdates } from "@/lib/venuePriceUpdates";
import type { PintPriceSplit } from "@/lib/pintDropAgreement";
import type { AnswerPublisher } from "@/lib/landingHero";
import { heldPriceEvidence, type HeldPrice } from "@/lib/heldPriceEvidence";
import type { PricedVenue } from "@/lib/priceUpdates";
import type { EstimatedPriceInput, ListedPriceInput, PriceStanding } from "@/lib/priceTier";
import { trustPillLabel } from "@/lib/trustPill";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import type { VenuePriceReadStatus } from "@/lib/mapExperienceLens";
import type { VenueDropReadStatus } from "@/lib/venueDropRead";
import { withZoneEstimate } from "@/lib/zonePriceEstimate";
import { venueHasRecordedPint, type ZonePintIndex } from "@/lib/zones";

export const PRICE_PENDING_LINE = "Loading prices…";

/** The price claim the overview area prints, in precedence order. */
export type VenuePriceLaneName =
  | "anchor"
  | "contributor"
  | "sourced"
  | "listed"
  | "provisional"
  | "disputed"
  | "baseline"
  | "estimate";

/**
 * A pint report that has NOT earned the map, as
 * `provisionalPriceDrop` (lib/venues.ts) found it. `observedAt` takes an epoch
 * or an ISO string because the drop signal carries epoch milliseconds and the
 * venue record carries ISO; `formatFreshness` reads both.
 */
export type ProvisionalPriceInput = {
  priceGbp: number;
  observedAt: string | number | null;
  /**
   * The public handle an unchecked report was logged under, or absent when
   * `isUncheckedPrice` (lib/pintDropReceipt.ts) is false. Its presence is the signal:
   * the lane that carries it prints no band, and the trust chip reads
   * `unchecked` (lib/pintTrust.ts `trustChipStateFor`).
   */
  uncheckedBy?: string | null;
};

/** The `uncheckedBy` key a lane carries, or nothing, so a billed lane's shape is unchanged. */
function uncheckedField(input: ProvisionalPriceInput): { uncheckedBy?: string } {
  return typeof input.uncheckedBy === "string" ? { uncheckedBy: input.uncheckedBy } : {};
}

/**
 * The figures a pub's drinkers DISAGREE about, as
 * `disputedPintPrices` (lib/venues.ts) found them, with the day the freshest of
 * them was logged. It carries no single figure on purpose: a split has none,
 * and the whole point of the lane is that we stop choosing one.
 */
export type DisputedPriceInput = {
  split: PintPriceSplit;
  observedAt: string | number | null;
};

/**
 * What the UK price bundle holds about this pub, already narrowed to the two
 * shapes lib/priceTier.ts takes.
 *
 * The bundle carries the rows; the DECISION about what they are worth stays
 * with `priceStandingFor`, so this is an input to the precedence rather than a
 * second opinion inside it. Absent means the bundle was not asked or could not
 * be read, which is why both fields are nullable and neither defaults.
 */
export type VenueBundlePrices = {
  listed?: ListedPriceInput | null;
  estimate?: EstimatedPriceInput | null;
};

/**
 * The winning lane and the value it prints. Each variant carries what its
 * branch needs, so the render component reads a narrowed figure off the
 * decision rather than re-testing the fields the decision was made on.
 */
export type VenuePriceLane =
  | { lane: "anchor"; anchorLabel: string; cheapestPrice: number }
  | { lane: "contributor"; contributorPrice: number }
  | {
      lane: "sourced";
      sourcedPrice: NonNullable<PricedVenue["sourcedPrice"]>;
      /** The figure itself. A sourced observation overwrites `cheapestPrice`
       *  in `mergePriceUpdates`, so the attribution row carries no price of its
       *  own and a surface printing one number needs it here. */
      cheapestPrice: number | null;
    }
  | { lane: "listed"; listed: ListedPriceInput; assumedPint?: true }
  | DrinkerReportLane
  | {
      lane: "baseline";
      cheapestPrice: number;
      /** The drink this figure buys, as the venue record names it. Null when it names none. */
      drinkLabel?: string | null;
      /**
       * What this figure is worth, DECIDED once here through the same reading
       * the landing answer card makes, so the peek, the Overview and the
       * landing cannot call one pub's own price three things.
       */
      standing: PriceStanding;
      /** Who published it, for the note that links out. Null when nobody did. */
      publisher: AnswerPublisher | null;
      /** ISO day the publisher's row was last read at its source. Null when no row records a read. */
      observedOn: string | null;
      /**
       * The slim index's own stamp for this figure - the publisher label and
       * read day `build_slim_index` wrote from the same rows the detail fetch
       * later returns. Present only while `prices` holds no matching row, so a
       * pin's sheet words the evidence the list already printed instead of
       * claiming "publisher not recorded" until the detail lands. It carries
       * no URL because the slim row never had one; the note prints the label
       * without a link rather than invent one.
       */
      listedIndex?: { label: string; observedOn: string } | null;
    }
  | {
      lane: "estimate";
      estimate: EstimatedPriceInput;
      /** What drinkers logged here that nobody has confirmed. The estimate stays the price until then. */
      report?: DrinkerReportLane;
    };

type DrinkerReportLane =
  | {
      lane: "provisional";
      provisionalPrice: number;
      observedAt: string | number | null;
      /** Present when this report is unchecked (see `ProvisionalPriceInput`). */
      uncheckedBy?: string;
    }
  | {
      lane: "disputed";
      split: PintPriceSplit;
      observedAt: string | number | null;
    };

/** Hold an estimate or an absence until the pub's price reads settle. */
export function venuePriceFallbackPending(
  lane: VenuePriceLane | null,
  priceReadStatus: VenuePriceReadStatus,
  dropReadStatus: VenueDropReadStatus = "ready",
): boolean {
  if (lane && (lane.lane !== "estimate" || lane.report)) return false;
  return priceReadStatus === "idle" || priceReadStatus === "loading" || dropReadStatus === "idle";
}

/**
 * Which price lane the supplied records support, or null when none qualify.
 *
 * A null lane alone cannot establish an absence while records are unread.
 * Pub surfaces also ask `venuePriceFallbackPending` and the drop-read guard
 * before offering the first-drop nudge.
 *
 * `sourcedPrice` is passed in rather than read off the venue because the
 * render component already holds it as a prop; both callers derive it the same
 * way, through `venueSourcedPrice`.
 */
export function venuePriceLane(
  venue: Pick<VenueWithPriceUpdates, "cheapestPrice" | "priceUpdates"> &
    Partial<Pick<Venue, "kind" | "anchorLabel" | "prices" | "priceSource" | "priceObservedAt" | "cheapestPint" | "measure">>,
  latestContributorPrice: number | null | undefined,
  sourcedPrice: PricedVenue["sourcedPrice"],
  bundle: VenueBundlePrices = {},
  provisional?: ProvisionalPriceInput | null,
  disputed?: DisputedPriceInput | null,
): VenuePriceLane | null {
  const cheapestPrice =
    venue.cheapestPrice !== null && venue.cheapestPrice !== undefined
      ? venue.cheapestPrice
      : null;
  if (!isPubVenueKind(venue.kind) && venue.anchorLabel && cheapestPrice !== null) {
    return { lane: "anchor", anchorLabel: venue.anchorLabel, cheapestPrice };
  }
  if (latestContributorPrice !== null && latestContributorPrice !== undefined) {
    return { lane: "contributor", contributorPrice: latestContributorPrice };
  }
  if (sourcedPrice) return { lane: "sourced", sourcedPrice, cheapestPrice };
  // A LISTED BUNDLE ROW OUTRANKS THE BASELINE, because it carries the page it
  // was published at and the day it was read, and the baseline carries a
  // hand-maintained stamp and often no publisher at all.
  if (bundle.listed) {
    const assumed = listedPintIsAssumed(bundle.listed, venue.priceUpdates?.drink);
    return { lane: "listed", listed: bundle.listed, ...(assumed ? { assumedPint: true } : {}) };
  }
  // ONE DRINKER'S REPORT SITS BELOW THE LISTED ROW AND ABOVE THE BASELINE. Below,
  // for the same reason the listed row outranks the baseline: it carries a page
  // a reader can open and this carries a drinker. Above, because a report from
  // this month is about tonight and a hand-stamped dataset row is not. It never
  // reaches a band, a bucket or a pin figure; only this area.
  // Where nothing else is recorded, the pin prints the estimate, so the estimate leads here too and the report rides with it.
  const report = drinkerReport(provisional, disputed);
  if (report && (cheapestPrice !== null || !bundle.estimate)) return report;
  if (cheapestPrice !== null) {
    // Lazy detail can contain a different drink at the same price. The pin carries its own serving.
    const name = venue.cheapestPint?.trim();
    const drinkLabel = name && listedBeerPintRow({ category: "beer", drinkLabel: name, servingSize: venue.measure })
      ? name : null;
    return { lane: "baseline", cheapestPrice, drinkLabel, ...heldPriceEvidence(venue, cheapestPrice) };
  }
  // AND A MODELLED FIGURE IS LAST, below every price somebody observed. It is
  // still a lane rather than nothing, because a pub we can say something honest
  // about is better than a blank.
  if (bundle.estimate) return { lane: "estimate", estimate: bundle.estimate, ...(report ? { report } : {}) };
  return null;
}

/**
 * What this month's drinkers logged here and nobody has confirmed. A split is
 * asked first, so a surface can never print one of two disagreeing figures as
 * the pub's single report. An unchecked report carries `uncheckedBy`, which
 * keeps the band and the provisional mark off it (captain decision 9).
 */
function drinkerReport(
  provisional: ProvisionalPriceInput | null | undefined,
  disputed: DisputedPriceInput | null | undefined,
): DrinkerReportLane | null {
  if (disputed && disputed.split.prices.length > 1) {
    return { lane: "disputed", split: disputed.split, observedAt: disputed.observedAt };
  }
  if (!provisional || !Number.isFinite(provisional.priceGbp)) return null;
  return {
    lane: "provisional",
    provisionalPrice: provisional.priceGbp,
    observedAt: provisional.observedAt,
    ...uncheckedField(provisional),
  };
}

/** The unconfirmed report a lane prints, as the price or below an estimate. */
export function venuePriceLaneReport(lane: VenuePriceLane | null): DrinkerReportLane | null {
  if (lane?.lane === "estimate") return lane.report ?? null;
  return lane?.lane === "provisional" || lane?.lane === "disputed" ? lane : null;
}

/** The modelled figure a surface shows: the decided lane's own, else the bundle's. */
export function venuePriceLaneEstimate(
  lane: VenuePriceLane | null,
  bundle: VenueBundlePrices,
): EstimatedPriceInput | null {
  if (lane?.lane === "estimate") return lane.estimate;
  return bundle.estimate ?? null;
}

/** A venue carrying whatever the UK price bundle holds about it. */
type VenueWithBundlePrices = Venue & { bundlePrices?: VenueBundlePrices | null };

/**
 * The bundle-price lane input every caller derives the same way, exactly as
 * `venueSourcedPrice` is derived. Absent reads as an empty answer rather than
 * as "no price": the bundle may simply not have been asked on this surface.
 */
export function venueBundlePrices(
  venue: Venue,
  zoneIndex?: ZonePintIndex | null,
): VenueBundlePrices {
  const read = (venue as VenueWithBundlePrices).bundlePrices;
  const bundle = read ?? {};
  const hasRecordedPrice = venueHasRecordedPint(venue, zoneIndex);
  // A slim pin can already carry a nearby estimate while its listed pint is still loading.
  if (hasRecordedPrice === true) {
    return bundle.estimate ? { ...bundle, estimate: null } : bundle;
  }
  if (read == null && hasRecordedPrice !== false) return bundle;
  return isPubVenueKind(venue.kind) ? withZoneEstimate(bundle, venue.zone, zoneIndex) : bundle;
}

/** The sourced-price lane input both callers derive the same way. */
export function venueSourcedPrice(venue: Venue): PricedVenue["sourcedPrice"] {
  return (venue as PricedVenue).sourcedPrice ?? null;
}

function heldListedDay(lane: HeldPrice): string | null {
  if (lane.standing === "listed" && lane.publisher && lane.observedOn) return lane.observedOn;
  return lane.listedIndex?.observedOn ?? null;
}

/** The one word a held price wears on every surface: "Listed", or "Price on record". */
export function heldPriceWord(lane: HeldPrice): string {
  return heldListedDay(lane) ? trustPillLabel("listed") : "Price on record";
}

/**
 * The figure a lane prints, for a compact surface that shows one number.
 *
 * `estimate` answers null on purpose: nobody observed a modelled figure, and
 * `priceStandingFigure` (lib/priceTier.ts) is the ONE place it may become a
 * string.
 */
export function venuePriceLaneObservedGbp(lane: VenuePriceLane): number | null {
  switch (lane.lane) {
    case "anchor":
      return lane.cheapestPrice;
    case "contributor":
      return lane.contributorPrice;
    case "sourced":
      return lane.cheapestPrice;
    case "listed":
      return lane.listed.priceGbp;
    case "provisional":
      return lane.provisionalPrice;
    // NO FIGURE. Two prices have no one number, and handing a compact surface
    // either of them would publish a price half the reporters did not pay.
    case "disputed":
      return null;
    case "baseline":
      return lane.cheapestPrice;
    case "estimate":
      return null;
  }
}

/**
 * Whether this lane's figure is a DRINKER'S OWN LOG.
 *
 * The prices-by-drink block words its absence as "no beer price logged here
 * yet", and a Pint Drop IS a log, so that line may not stand over one (#1426 follow-up).
 * A sourced, listed, baseline or modelled figure was not logged by a drinker,
 * so the line stays true beside those, and an anchor is not a pint at all.
 */
export function venuePriceLaneIsDrinkerLog(lane: VenuePriceLane): boolean {
  return lane.lane === "contributor" || venuePriceLaneReport(lane) !== null;
}

/**
 * The handle behind an UNCHECKED drinker's log (captain decision 9), or null
 * when the lane is not one or its report came with a bill. ONE reader, so a
 * surface asks this rather than testing the field, and every surface that
 * prints the figure keeps the band off it the same way.
 */
export function venuePriceLaneUncheckedBy(lane: VenuePriceLane | null): string | null {
  const report = venuePriceLaneReport(lane);
  return report?.lane === "provisional" && typeof report.uncheckedBy === "string" ? report.uncheckedBy : null;
}
