"use client";

// The root covers launches the pre-paint script could not decide.

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

import { readAuthCallbackAttempt } from "@/lib/authRedirect";
import {
  decideEntry,
  entryFirstRunHref,
  markSessionEntryConsumed,
  readEntryContext,
} from "@/lib/entryDecision";
import { clearNativeFirstRunHandoff, issueNativeFirstRunHandoff } from "@/lib/nativeFirstRun";

export default function AppEntryRoute(): null {
  const router = useRouter();
  const pathname = usePathname();
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    // AuthProvider owns root callbacks before the shell can choose a destination.
    const { href, search, hash } = window.location;
    const path = (pathname ?? "/") + search + hash;
    const decision = readAuthCallbackAttempt(href)
      ? null
      : decideEntry(readEntryContext(path), entryFirstRunHref());
    // The cold-start decision has now run for this session; every later arrival
    // at "/" (a deliberate in-app home tap) must stay on the landing page.
    // Stamp before acting so a slow route transition can't leave it unset.
    markSessionEntryConsumed();
    if (!decision) return;
    if (decision.kind !== "route") {
      clearNativeFirstRunHandoff();
      return;
    }
    if (decision.reason === "native-first-run") {
      // Eligibility is carried out-of-URL and consumed by the guarded route.
      issueNativeFirstRunHandoff();
    } else {
      clearNativeFirstRunHandoff();
    }
    router.replace<string>(decision.href);
  }, [router, pathname]);

  return null;
}
