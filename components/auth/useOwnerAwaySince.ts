"use client";

import { useState } from "react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { deviceOwnerAwaySince } from "@/lib/deviceAccountIdentity";
import { safeLocalStorage } from "@/lib/safeStorage";

/**
 * When this device's owner left, once a signed-out reader is known. Null for a
 * guest device. Held for the caller's lifetime, so a later sign-in keeps the
 * mounted form instead of swapping its saved records underneath it.
 */
export function useOwnerAwaySince(hydrated: boolean): number | null {
  const { signedOut } = useViewerSession();
  const [since, setSince] = useState<number | null>(null);
  if (since !== null || !hydrated || !signedOut) return since;
  const now = deviceOwnerAwaySince(safeLocalStorage());
  if (now !== null) setSince(now);
  return now;
}
