"use client";

import { useEffect } from "react";
import { trackEvent } from "@/lib/analytics";

/** Only a deliberate pub link counts. Map loads and restored sheets do not. */
export default function GuidePubClicks() {
  useEffect(() => {
    function record(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest(":is(.boroughPage, [data-pub-guide]) a[data-guide-plan]")) return trackEvent("pub_plan_clicked");
      const link = event.target.closest<HTMLAnchorElement>('a[href^="/map?"], a[href^="/pubs/"]');
      if (!link?.closest(".boroughPage, .guidesNights, [data-pub-guide]")) return;
      const url = new URL(link.href);
      // Pint Drop opens the composer for a selected pub. It is a contribution.
      const selectsPub = url.pathname === "/map" && url.searchParams.get("sel")?.trim() && !url.searchParams.has("log");
      if (/^\/pubs\/[^/]+$/.test(url.pathname) || selectsPub) {
        trackEvent("guide_pub_clicked");
      }
    }
    document.addEventListener("click", record);
    return () => document.removeEventListener("click", record);
  }, []);
  return null;
}
