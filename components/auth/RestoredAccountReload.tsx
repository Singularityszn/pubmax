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
      // Not `visibility`: a child that sets its own stays on screen.
      document.documentElement.style.display = "none";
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
