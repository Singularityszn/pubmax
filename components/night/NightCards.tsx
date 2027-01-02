"use client";

import nextDynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import MorningReentryCard from "@/components/night/MorningReentryCard";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";
import { isPlanActiveNow } from "@/lib/activePlan";
import { readShowableMorningNight } from "@/lib/morningReentry";

const NightModeCard = nextDynamic(
  () => import("@/components/night/NightModeCard").catch(() => ({ default: () => null })),
  { ssr: false },
);

// The end-of-night action can open before the rest of the shell is ready.
export default function NightCards({ showMorning }: { showMorning: boolean }) {
  const { user, accountRevision, loading, supabaseAuthState } = useAuth();
  const pathname = usePathname();
  const plan = useOwnedActivePlan();
  const [openedAt] = useState(Date.now);
  const [night] = useState(() => readShowableMorningNight(openedAt));
  if (!plan) return null;
  // On Tonight the card itself leads back to a recap that nobody has saved, and hides once it is done.
  // A completion can arm the morning reminder while Tonight is still in use.
  if (showMorning && night?.planId === plan.id && !isPlanActiveNow(plan, openedAt)
    && !loading && user && supabaseAuthState === "authenticated" && pathname !== "/tonight" && !pathname.startsWith("/plan/")) {
    return <MorningReentryCard key={`${user.id}:${accountRevision}:${plan.id}`} night={night} />;
  }
  return <NightModeCard />;
}
