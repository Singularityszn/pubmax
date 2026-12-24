"use client";

import { useCallback, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { isPlanActiveNow, subscribeActivePlan } from "@/lib/activePlan";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";
import { NIGHT_MODE_HASH } from "@/lib/nightCrawl";

/** On the map with tonight's walk drawn: the way back to check in. */
export default function NightMapReturn() {
  const ref = useOwnedActivePlan();
  const on = useSyncExternalStore(subscribeActivePlan, useCallback(() => isPlanActiveNow(ref, Date.now()), [ref]), () => false);
  if (!ref || !on) return null;
  return <Link className="mapRecenterBtn" prefetch={false} href={`/plan/${ref.id}${NIGHT_MODE_HASH}`}>
    <ArrowLeft size={14} aria-hidden />
    Back to Night mode
  </Link>;
}
