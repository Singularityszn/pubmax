"use client";

import { useEffect } from "react";
import { trackEvent } from "@/lib/analytics";

/** Only a deliberate pub link counts. Map loads and restored sheets do not. */
export default function GuidePubClicks() {
  useEffect(() => {
    function record(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('.boroughPage a[href^="/map?"], :is(.boroughPage, .guidesNights) a[href^="/pubs/"]');
      if (!link) return;
      const url = new URL(link.href);
      if (/^\/pubs\/[^/]+$/.test(url.pathname) || (url.pathname === "/map" && url.searchParams.get("sel"))) {
        trackEvent("guide_pub_clicked");
      }
    }
    document.addEventListener("click", record);
    return () => document.removeEventListener("click", record);
  }, []);
  return null;
}
