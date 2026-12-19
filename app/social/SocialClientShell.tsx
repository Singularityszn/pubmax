"use client";

import dynamic from "next/dynamic";

import { hasStoredBrowserSession } from "@/lib/authClient";
import { readConnection, shouldPrefetch } from "@/lib/prefetchVenue";
import { safeLocalStorage } from "@/lib/safeStorage";

// A stored session can get the code in parallel with account recovery.
// The account gate still owns mounting the feed and starting its reads.
if (
  typeof window !== "undefined" && !document.hidden && navigator.onLine &&
  shouldPrefetch(readConnection(navigator)) && hasStoredBrowserSession(safeLocalStorage())
) {
  void import("@/components/auth/BrowserAuthWarmup").catch(() => {});
  void import("./SocialPageClient").catch(() => {});
}

const SocialClientShell = dynamic(() => import("./SocialPageClient"));

export default SocialClientShell;
