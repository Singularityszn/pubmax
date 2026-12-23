"use client";

import { useEffect } from "react";

import { storedBrowserSessionUser } from "@/lib/authClient";
import { safeLocalStorage } from "@/lib/safeStorage";

/**
 * The back button can bring a page back exactly as the reader left it, with no
 * request and no new render. If the account on this device changed meanwhile,
 * that page still shows the earlier one, so it is hidden and loaded again.
 */
export default function RestoredAccountReload(): null {
  useEffect(() => {
    let leftAs: string | null = null;
    const onHide = () => { leftAs = storedBrowserSessionUser(safeLocalStorage()); };
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted || storedBrowserSessionUser(safeLocalStorage()) === leftAs) return;
      document.documentElement.style.visibility = "hidden";
      window.location.reload();
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);
  return null;
}
