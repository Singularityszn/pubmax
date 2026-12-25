import { analyticsCollectionAllowed, posthogDropsAutomatedBrowser, sendEventsBeacon, trackEvent } from "@/lib/analytics";
import type { BookingResolution } from "@/lib/venueExternalActions";
import type { VenueSignal } from "@/lib/venueSignals";

// One page load adds one to a pub's total for each signal, so a second look at
// the same sheet is not a second open. It lives in memory only: a stored list
// would be a history of the pubs this person opened.
const counted = new Set<string>();

/**
 * Add one to a pub's own daily total. This is its own message, never a field of
 * an analytics event, so the pub is never tied to a visitor (ADR 0009).
 */
export function countVenueSignal(venueId: string | undefined, signal: VenueSignal): void {
  try {
    const key = `${signal}:${venueId}`;
    if (!venueId || counted.has(key)) return;
    if (!analyticsCollectionAllowed() || posthogDropsAutomatedBrowser()) return;
    counted.add(key);
    sendEventsBeacon(JSON.stringify({ venueCount: { venueId, signal }, analyticsConsent: true }));
  } catch {
    /* A count must never break a tap. */
  }
}

export function trackBookingClick(venueId: string, tier: BookingResolution["tier"]): void {
  countVenueSignal(venueId, "booking");
  trackEvent("booking_click", { tier });
}
