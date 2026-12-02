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
        "The shade is the pub's pint price band.",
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
        "No pint price on the map yet. Open the pub to add one.",
    },
  ] as const;
}

/** One-liner for an unpriced pub sheet (no community row to hang trust on). */
export const UNPRICED_VENUE_TRUST_LINE =
  "Grey on the map means no pint price yet. Log tonight's price.";
