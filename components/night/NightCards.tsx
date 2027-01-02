"use client";

import nextDynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import MorningReentryCard from "@/components/night/MorningReentryCard";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";
import { isPlanActiveNow, isWithinRecapGrace } from "@/lib/activePlan";
import { readShowableMorningNight } from "@/lib/morningReentry";
import { readPendingPlanRecap } from "@/lib/planRecap";
import { isPlanOrInvite } from "@/lib/planPrompt";

// These prompts can only appear once the shell knows there is no night card.
const nothing = () => ({ default: () => null });
const A2HSInstallPrompt = nextDynamic(() => import("@/components/pwa/A2HSInstallPrompt").catch(nothing), {
  ssr: false,
});
const WebPushPrompt = nextDynamic(() => import("@/components/pwa/WebPushPrompt").catch(nothing), {
  ssr: false,
});
const CheapPintPingPrompt = nextDynamic(
  () => import("@/components/pwa/CheapPintPingPrompt").catch(nothing),
  { ssr: false },
);
const CreatePasswordPrompt = nextDynamic(
  () => import("@/components/auth/CreatePasswordPrompt").catch(nothing),
  { ssr: false },
);

const NightModeCard = nextDynamic(
  () => import("@/components/night/NightModeCard").catch(() => ({ default: () => null })),
  { ssr: false },
);

// The end-of-night action can open before the rest of the shell is ready.
export default function NightCards({ showMorning, showPrompts }: { showMorning: boolean; showPrompts: boolean }) {
  const { user, accountRevision, loading, supabaseAuthState } = useAuth();
  const pathname = usePathname();
  const plan = useOwnedActivePlan();
  const [openedAt] = useState(Date.now);
  const [night] = useState(() => readShowableMorningNight(openedAt));
  // An unsaved recap opens from the Night card, so the reminder waits for the next visit.
  const [unsaved] = useState(() => {
    const recap = night && readPendingPlanRecap(night.planId);
    return Boolean(recap && isWithinRecapGrace(recap.completedAt, openedAt));
  });
  const prompts = showPrompts && !isPlanOrInvite(pathname) ? (
    <>
      <A2HSInstallPrompt />
      <WebPushPrompt />
      <CheapPintPingPrompt />
      <CreatePasswordPrompt />
    </>
  ) : null;
  if (!plan) return prompts;
  // On Tonight the card itself leads back to a recap that nobody has saved, and hides once it is done.
  // A completion can arm the morning reminder while Tonight is still in use.
  if (showMorning && !unsaved && night?.planId === plan.id && !isPlanActiveNow(plan, openedAt)
    && !loading && user && supabaseAuthState === "authenticated" && pathname !== "/tonight" && !pathname.startsWith("/plan/")) {
    return <MorningReentryCard key={`${user.id}:${accountRevision}:${plan.id}`} night={night} />;
  }
  return <NightModeCard>{prompts}</NightModeCard>;
}
