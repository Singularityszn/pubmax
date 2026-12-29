"use client";

import { useEffect } from "react";

import { shouldWarmMapIntent } from "@/lib/mapWarmup";

/** The service worker holds the Plan document and its build files when it hears this (public/sw-shelf.js). */
const HOLD_PLAN_SAY = "pubmax:hold-plan";
/** Browsers with no idle callback still leave the card its first moments. */
const NO_IDLE_CALLBACK_WAIT_MS = 2_000;

// One ask per page view: a second pub card costs nothing.
let asked = false;

/**
 * Asks the service worker to hold Plan ahead of a full page load to it, once `wanted` and the page
 * is idle. Save-Data, 2G, no connection and a hidden tab skip it.
 *
 * The form's own code is not fetched here. An `import()` on this page downloads other files than the
 * ones a fresh Plan page asks for, because Turbopack builds each lazy file for the page that asks.
 */
export function useWarmPlanPage(wanted: boolean): void {
  useEffect(() => {
    if (!wanted || asked) return;
    const ask = () => {
      if (asked || document.visibilityState !== "visible" || !navigator.onLine || !shouldWarmMapIntent(navigator)) return;
      asked = true;
      void navigator.serviceWorker?.ready.then((worker) => worker.active?.postMessage({ type: HOLD_PLAN_SAY }));
    };
    if (typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(ask);
      return () => window.cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(ask, NO_IDLE_CALLBACK_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [wanted]);
}
