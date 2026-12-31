"use client";

import nextDynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import MorningReentryCard from "@/components/night/MorningReentryCard";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";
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
  const [night] = useState(() => readShowableMorningNight());
  if (!plan) return null;
  // An unsaved recap also keeps the Tonight button alive for a day.
  if (showMorning && night?.planId === plan.id && !loading && user && supabaseAuthState === "authenticated"
    && !pathname.startsWith("/plan/")) {
    if (pathname === "/tonight") return null;
    return <MorningReentryCard key={`${user.id}:${accountRevision}:${plan.id}`} night={night} />;
  }
  return <NightModeCard />;
}
