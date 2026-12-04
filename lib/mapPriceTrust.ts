// Pin colour / mark trust explainer. One vocabulary with the sheet and legend —
// never a second invented story about why a pin is grey or provisional.

import { COMMUNITY_PROVISIONAL_SHORT_NOTE } from "@/lib/communityPrice";

export type MapPriceTrustBeat = {
  id: "trusted" | "provisional" | "unknown";
  title: string;
  detail: string;
};

/**
 * The three trust states a drinker needs before the map feels honest.
 * Reuses the provisional short note and the legend's unknown framing.
 */
export function mapPriceTrustBeats(): readonly MapPriceTrustBeat[] {
  return [
    {
      id: "trusted",
      title: "Coloured pin",
      detail:
        "The shade is the pub's pint band, from a listed or logged price on record. At a pub with no other price, one signed-in drinker's price colours the pin. Where a price is listed, a logged price needs a second drinker to report a similar price.",
    },
    {
      id: "provisional",
      title: "Small blue mark",
      detail: COMMUNITY_PROVISIONAL_SHORT_NOTE,
    },
    {
      id: "unknown",
      title: "Grey pin",
      detail:
        "No trusted pint price on the map yet. The pub may still have a dated row on its sheet.",
    },
  ] as const;
}

/** One-liner for an unpriced pub sheet (no community row to hang trust on). */
export function unpricedVenueTrustLine(replacesEstimate: boolean): string {
  return replacesEstimate
    ? "Grey on the map means no trusted pint price yet. Log tonight's price and it goes on the map."
    : "Grey on the map means no trusted pint price yet. Log tonight's price and a second drinker can move it.";
}
