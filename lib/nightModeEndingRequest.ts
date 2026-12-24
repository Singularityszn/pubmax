// Keep the Plan and recap imports out of the initial shell bundle.
export const NIGHT_MODE_ENDING_HANDOFF_EVENT = "pubmaxx:night-mode-ending-handoff";

// The outbox can confirm a stop before the shell subscribes. Once requested,
// the card stays mounted when the rest of the deferred shell loads.
let requested = false;

export function announceNightModeEnding(planId: string): void {
  requested = true;
  window.dispatchEvent(new CustomEvent(NIGHT_MODE_ENDING_HANDOFF_EVENT, { detail: { planId } }));
}

export function nightModeEndingRequested(): boolean {
  return requested;
}

export function subscribeNightModeEndingRequest(listener: () => void): () => void {
  window.addEventListener(NIGHT_MODE_ENDING_HANDOFF_EVENT, listener);
  return () => window.removeEventListener(NIGHT_MODE_ENDING_HANDOFF_EVENT, listener);
}
