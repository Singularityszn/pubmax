"use client";

import { useCallback, useSyncExternalStore } from "react";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeft } from "lucide-react";

import { isPlanActiveNow, subscribeActivePlan } from "@/lib/activePlan";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";
import { useAccountlessSeat } from "@/components/plan/useGuestPlans";
import { NIGHT_MODE_HASH } from "@/lib/nightCrawl";

/** The plan whose night is on now, or null. Night mode needs an account, so a seat without one has none. */
export function useNightOn(): string | null {
  const ref = useOwnedActivePlan();
  const accountless = useAccountlessSeat(ref?.id ?? "");
  const nightOn = useSyncExternalStore(subscribeActivePlan, useCallback(() => ref && isPlanActiveNow(ref, Date.now()) ? ref.id : null, [ref]), () => null);
  return accountless ? null : nightOn;
}

/** The way back from the map to check in. */
export function NightMapReturn({ planId }: { planId: string }) {
  return <Link className="mapRecenterBtn" prefetch={false} href={`/plan/${planId}${NIGHT_MODE_HASH}`}>
    <ArrowLeft size={ICON_SIZE.inline} aria-hidden />
    Back to Night mode
  </Link>;
}
