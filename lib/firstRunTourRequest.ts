// A reader asked to see the map tips again. The tour opens on that request
// even when it was seen, and the shell mounts it before the deferred extras.
// This module imports nothing, so the root shell pays only for this flag.

const CHANGE_EVENT = "pubmax:first-run-tour-request";

let requested = false;

function notify(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function requestFirstRunTour(): void {
  if (requested) return;
  requested = true;
  notify();
}

export function clearFirstRunTourRequest(): void {
  if (!requested) return;
  requested = false;
  notify();
}

export function firstRunTourRequested(): boolean {
  return requested;
}

export function subscribeFirstRunTourRequest(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}
