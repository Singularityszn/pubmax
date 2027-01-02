"use client";

// Site-wide Night Crawl outbox flusher. NightCrawlMode also flushes while the
// plan page is open; this host keeps held arrive/skip mutations moving when the
// drinker leaves /plan/[id] and signal returns elsewhere in the app.
// PlanMutationOutboxWake loads it on any page that has something to send.

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { requestNightModeEndingFromFlush } from "@/lib/nightModeHandoff";
import {
  applyActivePlanFlushRollbacks,
  flushPlanMutationOutbox,
  releaseUndoableArrivals,
  subscribePlanMutationOutbox,
} from "@/lib/planMutationOutbox";

export default function PlanMutationOutboxHost() {
  const pathname = usePathname();
  // The next page has no Undo for it, so what waits leaves with this one.
  useEffect(() => releaseUndoableArrivals, [pathname]);
  useEffect(() => {
    const flush = () => {
      void flushPlanMutationOutbox().then((results) => {
        applyActivePlanFlushRollbacks(results);
        for (const result of results) {
          if (result.outcome === "confirmed") {
            requestNightModeEndingFromFlush(result);
          }
        }
      });
    };
    // A phone that goes in a pocket may not come back tonight, so what waits leaves now.
    const onVisibility = () => {
      if (document.visibilityState === "hidden") releaseUndoableArrivals();
      else flush();
    };
    // Signal can go again, so an arrival uses it while it is here.
    const onOnline = () => {
      releaseUndoableArrivals();
      flush();
    };
    flush();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", releaseUndoableArrivals);
    window.addEventListener("online", onOnline);
    const unsub = subscribePlanMutationOutbox(flush);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", releaseUndoableArrivals);
      window.removeEventListener("online", onOnline);
      unsub();
    };
  }, []);

  return null;
}
