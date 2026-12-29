// Browser-safe. WHEN A PUB'S PINT GOT CHEAPER: the one rule every "Cheaper now"
// surface calls. It compares two Pint Drops and nothing else. A listed,
// harvested, historical or area-estimate price never reaches it.
//
// Authority is not decided here. It is the pin's own reading (`pintTrustFor`,
// lib/pintTrust.ts). The newest drop must be what paints the pin now. The new
// figure must have taken the pin in the last 24 hours, and the reference is what
// painted the pin just before it did. A later drinker who agrees with the new
// figure adds evidence and never moves the reference.

import { drinkAgreementKey, pintDropsAgree } from "@/lib/pintDropAgreement";
import { currencyForVenueId, formatMoney } from "@/lib/formatGbp";
import { observationOrderOf } from "@/lib/priceObservationDate";
import { PINT_TRUST_PIN_PAINT, pintTrustFor } from "@/lib/pintTrust";
import type { SummaryDrop } from "@/lib/venues";

const HOUR_MS = 60 * 60 * 1000;
const FRESH_MS = 24 * HOUR_MS;
const REFERENCE_MAX_AGE_MS = 90 * 24 * HOUR_MS;
const MIN_FALL_PENNIES = 30;

export type PriceFall = {
  venueId: string;
  /** The drink as the newest drop names it. */
  drink: string;
  nowGbp: number;
  wasGbp: number;
  /** When the newest drop was logged (ISO). */
  loggedAt: string;
};

/** The drop whose figure paints the pin, or null. */
function authorityDrop(drops: readonly SummaryDrop[], now: number): SummaryDrop | null {
  const reading = pintTrustFor(drops, now);
  return PINT_TRUST_PIN_PAINT[reading.state] === "authority" ? reading.drop : null;
}

function pennies(priceGbp: number): number {
  return Math.round(priceGbp * 100);
}

/**
 * The pub's price fall, or null. `drops` are the pub's visible Pint Drops.
 * Demo seeds and unsent drops are ignored here, as the authority lane ignores them.
 */
export function priceFallFor(
  venueId: string,
  drops: readonly SummaryDrop[],
  nowDate: Date,
): PriceFall | null {
  const now = nowDate.getTime();
  const organic = drops.filter((drop) => !drop.optimistic && drop.provenance !== "demo");
  let newest: SummaryDrop | null = null;
  let newestAt = Number.NEGATIVE_INFINITY;
  for (const drop of organic) {
    const at = observationOrderOf(drop.createdAt, now);
    if (at > newestAt) {
      newest = drop;
      newestAt = at;
    }
  }
  if (!newest || now - newestAt > FRESH_MS) return null;
  if (authorityDrop(organic, now) !== newest) return null;
  const drink = drinkAgreementKey(newest);
  if (drink === null) return null;

  const lead = newest;
  const atOf = (drop: SummaryDrop) => observationOrderOf(drop.createdAt, now);
  const agreeing = organic.filter((drop) => pintDropsAgree(drop, lead)).sort((a, b) => atOf(a) - atOf(b));
  const takeover = agreeing.find((drop) => {
    const held = authorityDrop(organic.filter((other) => atOf(other) <= atOf(drop)), now);
    return held !== null && pintDropsAgree(held, lead);
  });
  if (!takeover || now - atOf(takeover) > FRESH_MS) return null;

  // A drop that names no drink can still be the second drinker behind a figure.
  const earlier = organic.filter((drop) => {
    if (atOf(drop) >= atOf(takeover)) return false;
    const key = drinkAgreementKey(drop);
    return key === null || key === drink;
  });
  const reference = authorityDrop(earlier, now);
  if (!reference || drinkAgreementKey(reference) !== drink) return null;
  if (now - atOf(reference) > REFERENCE_MAX_AGE_MS) return null;

  const nowPennies = pennies(newest.priceGbp!);
  const wasPennies = pennies(reference.priceGbp!);
  if (wasPennies - nowPennies < MIN_FALL_PENNIES) return null;
  return {
    venueId,
    drink: newest.drink.trim(),
    nowGbp: nowPennies / 100,
    wasGbp: wasPennies / 100,
    loggedAt: newest.createdAt,
  };
}

/** "Cheaper now: £4.20, was £5.00" */
export function cheaperNowLine(fall: PriceFall): string {
  const currency = currencyForVenueId(fall.venueId);
  return `Cheaper now: ${formatMoney(fall.nowGbp, currency)}, was ${formatMoney(fall.wasGbp, currency)}`;
}
