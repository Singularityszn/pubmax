"use client";

import nextDynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { isPlanOrInvite } from "@/lib/planPrompt";

import MorningReentryCard from "@/components/night/MorningReentryCard";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";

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
export default function NightCards({ showMorning }: { showMorning: boolean }) {
  const plan = useOwnedActivePlan();
  const pathname = usePathname();
  const prompts = showMorning && !isPlanOrInvite(pathname) ? (
    <>
      <A2HSInstallPrompt />
      <WebPushPrompt />
      <CheapPintPingPrompt />
      <CreatePasswordPrompt />
    </>
  ) : null;
  return (
    <>
      {plan ? <NightModeCard>{prompts}</NightModeCard> : prompts}
      {showMorning ? <MorningReentryCard /> : null}
    </>
  );
}
