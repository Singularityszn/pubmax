/** What a pub's daily counts add up. Migration 0325 holds the same list in its CHECK. */
const VENUE_SIGNALS = ["opened", "directions", "menu", "booking", "shared"] as const;
export type VenueSignal = (typeof VENUE_SIGNALS)[number];

export function isVenueSignal(value: unknown): value is VenueSignal {
  return (VENUE_SIGNALS as readonly unknown[]).includes(value);
}
