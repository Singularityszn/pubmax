// The answer-first sentence and dated title every priced guide page opens with:
// "The cheapest listed pint in Camden is £3.40 at Ye Olde Swiss Cottage (Pale
// Ale, checked 9 November 2026)." One wording, so the borough, area, station
// and drink pages answer the same question the same way. Pure.

import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import type { PriceCurrency } from "@/lib/formatGbp";
import { formatPrice } from "@/lib/venues";

export type AnswerPint = {
  priceGbp: number;
  currency?: PriceCurrency;
  venueName: string;
  drink?: string | null;
  observedAt?: string | null;
  /** Said straight after the pub's name, such as ", near Soho". */
  venueSuffix?: string;
};

/** The sentence as text, and as parts so a page can mark up the price, the pub and the date. */
export type CheapestAnswer = {
  intro: string;
  price: string;
  venue: string;
  suffix: string;
  drink: string | null;
  checked: { iso: string; label: string } | null;
  text: string;
};

/** `subject` names what and where: "pint in Camden", "Guinness pint in London". */
export function cheapestAnswer(subject: string, pint: AnswerPint): CheapestAnswer {
  const read = pintObservationTime(pint.observedAt ?? undefined);
  const checked = read === null ? null : { iso: new Date(read).toISOString(), label: formatObservedDate(new Date(read)) };
  const drink = pint.drink?.trim() || null;
  const detail = [drink, checked ? `checked ${checked.label}` : null].filter(Boolean).join(", ");
  const intro = `The cheapest listed ${subject} is `;
  const price = formatPrice(pint.priceGbp, pint.currency);
  const suffix = pint.venueSuffix ?? "";
  return {
    intro, price, venue: pint.venueName, suffix, drink, checked,
    text: `${intro}${price} at ${pint.venueName}${suffix}${detail ? ` (${detail})` : ""}.`,
  };
}

/** The newest real observation among the values, as an ISO instant, or null. */
export function newestRead(values: readonly (string | null | undefined)[]): string | null {
  let newest: number | null = null;
  for (const value of values) {
    const read = pintObservationTime(value ?? undefined);
    if (read !== null && (newest === null || read > newest)) newest = read;
  }
  return newest === null ? null : new Date(newest).toISOString();
}

const CHECKED_MONTH = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});

/** "Cheapest pints in Camden - prices checked Nov 2026", dated by the newest listed price. */
export function checkedTitle(base: string, observed: readonly (string | null | undefined)[]): string {
  const newest = newestRead(observed);
  return newest ? `${base} - prices checked ${CHECKED_MONTH.format(new Date(newest))}` : base;
}
