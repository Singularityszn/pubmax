"use client";

import { useSyncExternalStore } from "react";

import { matchesMedia, subscribeMedia } from "./mediaQuery";

/** The pointer can hover and aim: a mouse or a trackpad, not a finger. */
export const FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine)";

function subscribe(onChange: () => void): () => void {
  return subscribeMedia(FINE_POINTER_QUERY, onChange);
}

function read(): boolean {
  return matchesMedia(FINE_POINTER_QUERY);
}

/**
 * True while the reader's pointer can hover, read live. The server and the
 * hydrating render answer false, so a hover-only affordance is the client's
 * second paint and never a hydration mismatch. CSS says the same thing with
 * `@media (hover: hover) and (pointer: fine)`; this is for what CSS cannot
 * choose, such as which component to load.
 */
export function useFinePointer(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
