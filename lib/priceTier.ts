// What a price surface may CLAIM about one pub's pint, and nothing about how
// that claim looks.
//
// Listed and modelled prices retain their standing and evidence internally.
// `priceStandingFigure` formats both for display.
//
// A `confirmed` input comes from the community confirmation path. A public
// publisher URL and its read timestamp do not supply community confirmation.
//
// This module imports one leaf formatter and nothing else, so a surface that
// needs a standing does not pull the venue index in behind it.

import { isPastObservation } from "@/lib/priceObservationDate";
import { formatGbp } from "@/lib/formatGbp";

/**
 * The closed set, weakest claim last. A surface narrows FROM this list; it
 * never restates it, because a standing added in one place and missed in
 * another is how an estimate starts reading as a published price.
 */
export const PRICE_STANDINGS = ["confirmed", "listed", "estimate", "none"] as const;
export type PriceStanding = (typeof PRICE_STANDINGS)[number];

/** Why a pub landed on the standing it did. Surfaces may word this; none may re-derive it. */
type PriceStandingReason =
  | "confirmed"
  | "listed_with_source"
  | "modelled"
  | "nothing_known";

/** A price somebody confirmed through the community confirmation path. */
export type ConfirmedPriceInput = {
  priceGbp: number;
  observedAt: string;
};

/** A publicly listed price with its source link and observation date, including a publisher-dated price record. */
export type ListedPriceInput = {
  priceGbp: number;
  sourceUrl: string;
  observedAt: string;
  publisher?: string | null;
  drinkLabel?: string;
  servingSize?: string;
  provenance?: "first-party" | "third-party-reported";
  checkedAt?: string;
};

/**
 * A price nobody published. `basis`, `sampleSize` and `computedAt` are not
 * decoration: they are what makes the estimate answerable, and validate-data
 * refuses an estimate row without them.
 */
export type EstimatedPriceInput = {
  priceGbp: number;
  basis: string;
  sampleSize: number;
  computedAt: string;
};

export type PriceStandingInput = {
  confirmed?: ConfirmedPriceInput | null;
  listed?: ListedPriceInput | null;
  estimate?: EstimatedPriceInput | null;
};

export type PriceStandingDecision = {
  standing: PriceStanding;
  reason: PriceStandingReason;
  priceGbp: number | null;
  /** Present only on `listed`, because only a listed price has one to show. */
  sourceUrl: string | null;
  /** The day the figure was observed or modelled. Absent on `none`. */
  asOf: string | null;
  /** Present only on `estimate`. */
  basis: string | null;
  /** Present only on `estimate`. */
  sampleSize: number | null;
};

function isFinitePrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function isValidObservationDate(value: string): boolean {
  const timestamp = Date.parse(value);
  return isPastObservation(timestamp);
}

function isPublicHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

const NOTHING: PriceStandingDecision = {
  standing: "none",
  reason: "nothing_known",
  priceGbp: null,
  sourceUrl: null,
  asOf: null,
  basis: null,
  sampleSize: null,
};

/**
 * THE ONE decision. Strongest claim the evidence supports, never stronger.
 *
 * A price does not age out (captain, 5 Dec 2026: prices change only when we
 * say so). The day a price was read stays on the decision as evidence, and no
 * surface uses it to hide the price.
 */
export function priceStandingFor(input: PriceStandingInput): PriceStandingDecision {
  const confirmed = input.confirmed;
  if (confirmed && isFinitePrice(confirmed.priceGbp) && isValidObservationDate(confirmed.observedAt)) {
    return {
      standing: "confirmed",
      reason: "confirmed",
      priceGbp: confirmed.priceGbp,
      sourceUrl: null,
      asOf: confirmed.observedAt,
      basis: null,
      sampleSize: null,
    };
  }

  const listed = input.listed;
  if (listed && isFinitePrice(listed.priceGbp) && isPublicHttpUrl(listed.sourceUrl) && isValidObservationDate(listed.observedAt)) {
    return {
      standing: "listed",
      reason: "listed_with_source",
      priceGbp: listed.priceGbp,
      sourceUrl: listed.sourceUrl,
      asOf: listed.observedAt,
      basis: null,
      sampleSize: null,
    };
  }

  const estimate = input.estimate;
  if (
    estimate &&
    isFinitePrice(estimate.priceGbp) &&
    typeof estimate.basis === "string" &&
    estimate.basis.trim().length > 0 &&
    Number.isInteger(estimate.sampleSize) &&
    estimate.sampleSize > 0 &&
    Number.isFinite(Date.parse(estimate.computedAt))
  ) {
    return {
      standing: "estimate",
      reason: "modelled",
      priceGbp: estimate.priceGbp,
      sourceUrl: null,
      asOf: estimate.computedAt,
      basis: estimate.basis,
      sampleSize: estimate.sampleSize,
    };
  }

  return NOTHING;
}

// A standing has NO TONE. It used to (green confirmed, amber listed, blue
// modelled, grey none) and the captain saw a green "Confirmed" over a dear
// pint. Captain's law 2026-09-05: colour on a price is its BAND
// (lib/priceBand.ts) and nothing else.

/** The short word a pill wears. */
export function priceStandingLabel(standing: PriceStanding): string {
  switch (standing) {
    case "confirmed":
      return "Confirmed";
    case "listed":
      return "Listed";
    case "estimate":
      return "Estimated";
    case "none":
      return "No price yet";
  }
}

/**
 * THE ONE place a standing's figure becomes a string. `none` has no figure, and
 * says so by answering null rather than an empty string a caller might render.
 */
export function priceStandingFigure(decision: PriceStandingDecision): string | null {
  if (decision.priceGbp === null) return null;
  return formatGbp(decision.priceGbp);
}

/**
 * Whether this standing may reach a surface that speaks with authority: the pin
 * price label, the cheapest-pint buckets, the Pint Index, any current-price
 * merge. An estimate may NOT, for the same reason a historical price may not:
 * it is not an observation of tonight, and a modelled figure inside a citable
 * lane would be a number nobody can correct.
 */
export function standingCarriesAuthority(standing: PriceStanding): boolean {
  return standing === "confirmed" || standing === "listed";
}
