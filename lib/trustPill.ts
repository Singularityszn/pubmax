// The words a trust pill prints. Pure: no React, no store.
//
// ONE DECIDER, AND IT IS NOT THIS FILE. What a price is worth is
// `lib/priceTier.ts`: the four standings, the labels and the figure
// formatter all live there, and this module only turns a decided standing into
// the text a pill shows. Captain decision 2026-09-03: this file used to carry a
// second tone vocabulary (`confirmed | none | held`, amber held back until
// London was re-collected) and the two drifted apart within a day of each other
// shipping. The hold is over and the vocabulary is one.
//
// Colour follows the price band alone (lib/priceBand.ts). Components decide
// whether to display a standing label under docs/VOICE.md.

import {
  priceStandingLabel,
  type PriceStanding,
} from "@/lib/priceTier";

const LONDON_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});

function sept(text: string): string {
  return text.replace(/\bSep\b/, "Sept");
}


/** "3 Sept 2026" in London time, always with the year: for text frozen once it is made. */
export function formatTrustDate(atMs: number): string {
  return sept(LONDON_DATE.format(new Date(atMs)));
}

// No tone lives here. Colour on the pill is the price BAND of the figure it
// prints (lib/priceBand.ts), and the standing is carried by the word alone.

/**
 * The label for a standing. A price shows no date (captain, 5 Dec 2026).
 *
 * The word comes from `priceStandingLabel`, so a standing renamed there is
 * renamed here, and a fifth standing added there cannot silently print nothing.
 */
export function trustPillLabel(standing: PriceStanding): string {
  return priceStandingLabel(standing);
}

