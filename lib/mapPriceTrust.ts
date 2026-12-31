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
        "Green is cheap, red is expensive.",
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
        "No pint price yet.",
    },
  ] as const;
}

/** One-liner for an unpriced pub sheet (no community row to hang trust on). */
export function unpricedVenueTrustLine(replacesEstimate: boolean): string {
  return replacesEstimate
    ? "No pint price yet. Log one and it goes on the map."
    : "No pint price yet.";
}
