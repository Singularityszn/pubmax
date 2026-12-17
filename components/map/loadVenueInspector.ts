import { shouldWarmMapIntent } from "@/lib/mapWarmup";
import { PINS_VISIBLE_EVENT } from "@/lib/performanceMarks";

export function loadVenueInspector() {
  return import("@/components/map/VenueInspector");
}

let warming: Promise<void> | undefined;
export function warmVenueInspector(): Promise<void> {
  if (!shouldWarmMapIntent(navigator)) return Promise.resolve();
  return warming ??= loadVenueInspector().then(() => {}, () => {});
}

// The controller can arrive after this event. Listen in the live map entry
// and share the same request with the first tap and the secondary data hold.
if (typeof window !== "undefined") {
  window.addEventListener(PINS_VISIBLE_EVENT, () => { void warmVenueInspector(); }, { once: true });
}
