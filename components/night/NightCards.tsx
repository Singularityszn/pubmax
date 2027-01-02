"use client";

import nextDynamic from "next/dynamic";

import MorningReentryCard from "@/components/night/MorningReentryCard";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";

const NightModeCard = nextDynamic(
  () => import("@/components/night/NightModeCard").catch(() => ({ default: () => null })),
  { ssr: false },
);

// The end-of-night action can open before the rest of the shell is ready.
export default function NightCards({ showMorning, children }: { showMorning: boolean; children?: React.ReactNode }) {
  const plan = useOwnedActivePlan();
  return (
    <>
      {plan ? <NightModeCard>{children}</NightModeCard> : children}
      {showMorning ? <MorningReentryCard /> : null}
    </>
  );
}
