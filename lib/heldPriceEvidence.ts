// What the price we hold for a pub is worth, read once for every surface that
// names it: the peek, the Overview, the Prices tab, and the drop merge that
// decides whether a verified submission supersedes it.
//
// This is a leaf for one reason: lib/venues.ts's drop merge needs the same
// reading, and the lane module cannot answer it there - zonePriceEstimate
// already carries venuePriceLane back into venues' own graph, so importing it
// would close a cycle.

import { answerEvidenceFor, type AnswerPublisher } from "@/lib/landingHero";
import type { PriceStanding } from "@/lib/priceTier";
import type { Venue } from "@/lib/venues";

/** The evidence the held price carries; the baseline lane picks these fields. */
export type HeldPrice = {
  standing: PriceStanding;
  publisher: AnswerPublisher | null;
  observedOn: string | null;
  listedIndex?: { label: string; observedOn: string } | null;
};

/**
 * What the price we hold for a pub is worth, read once for every surface that
 * names it: the peek, the Overview and the Prices tab.
 */
export function heldPriceEvidence(
  venue: Partial<Pick<Venue, "prices" | "priceSource" | "priceObservedAt">>,
  cheapestPrice: number,
  now: number = Date.now(),
): HeldPrice {
  const { publisher, standing, observedOn } = answerEvidenceFor(
    { priceGbp: cheapestPrice, prices: venue.prices ?? [] },
    now,
  );
  // The stamp may only speak for the figure the index itself holds: once
  // price rows exist, a `cheapestPrice` no row carries is somebody else's
  // figure (a merged observation), and the stamp would misattribute it.
  const listedIndex =
    publisher || (venue.prices?.length ?? 0) > 0 ? null : indexListedStamp(venue);
  return {
    standing,
    publisher,
    observedOn: observedOn ?? listedIndex?.observedOn ?? null,
    ...(listedIndex ? { listedIndex } : {}),
  };
}

/**
 * Whether the figure a pub holds carries evidence a reader can check: a named
 * publisher or a read day. A verified community submission supersedes a held
 * figure that fails this whatever the direction (#3550); a figure that passes
 * keeps the cheaper-wins rule. An unpriced venue holds nothing, so it answers
 * false.
 *
 * The read day can arrive on its own only through a price row; the index
 * stamp never supplies one without the publisher it belongs to
 * (indexListedStamp refuses a label-less or date-less stamp), so "a read day
 * with no publisher" is only ever row-level evidence.
 */
export function heldFigureEvidenced(
  venue: Partial<Pick<Venue, "prices" | "priceSource" | "priceObservedAt">>,
  cheapestPrice: number | null | undefined,
  now: number = Date.now(),
): boolean {
  if (typeof cheapestPrice !== "number" || !Number.isFinite(cheapestPrice)) return false;
  const held = heldPriceEvidence(venue, cheapestPrice, now);
  return held.publisher !== null || held.observedOn !== null
    || ((venue.prices?.length ?? 0) === 0 && Boolean(venue.priceSource?.trim()));
}

/**
 * The index stamp as listing evidence, or null. `priceSource` and
 * `priceObservedAt` are written by the same `legacyCheapestPriceEvidence`
 * reading the detail rows get, so they assert a named publisher and a read day
 * - never a URL, which the slim row does not carry. The stamp is carried at
 * any age: an old read is stale evidence the caption and the age line can
 * word honestly, while dropping it would let the sheet call a recorded
 * publisher missing.
 */
function indexListedStamp(venue: {
  priceSource?: string;
  priceObservedAt?: string;
}): { label: string; observedOn: string } | null {
  const label = venue.priceSource?.trim();
  const observedOn = venue.priceObservedAt?.trim();
  if (!label || !observedOn || !/^\d{4}-\d{2}-\d{2}$/.test(observedOn)) return null;
  if (!Number.isFinite(Date.parse(`${observedOn}T00:00:00.000Z`))) return null;
  return { label, observedOn };
}
