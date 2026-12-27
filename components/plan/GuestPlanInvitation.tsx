"use client";

import type { Route } from "next";
import Link from "next/link";
import { type ReactNode, useSyncExternalStore } from "react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { dismissGuestPlanAsk, parseGuestPlans, readGuestPlansSnapshot, subscribeGuestPlans } from "@/lib/guestPlanDevice";

function useGuestPlans() {
  return parseGuestPlans(useSyncExternalStore(subscribeGuestPlans, readGuestPlansSnapshot, () => ""));
}

/**
 * The account ask for a Plan saved with no account. It waits until the link is
 * out, and one dismissal ends it for this browser.
 */
export default function GuestPlanInvitation({ planId }: { planId: string }) {
  const plans = useGuestPlans();
  if (plans.askDismissed || !plans.shared(planId)) return null;
  return (
    <p className="planInviteNext__ask">
      <span>Keep this plan on every device and see who&rsquo;s coming.</span>
      <span>
        <Link<string> href={`/login?from=${encodeURIComponent(`/plan/${planId}`)}` as Route} prefetch={false}>Sign in</Link>
        <button type="button" className="pressable" onClick={dismissGuestPlanAsk}>Not now</button>
      </span>
    </p>
  );
}

/** Says so when this browser saved the Plan with no account and no longer holds its seat. Anyone else gets `children`. */
export function GuestPlanKeyLost({ planId, children }: { planId: string; children: ReactNode }) {
  const { signedOut } = useViewerSession();
  const plans = useGuestPlans();
  if (!signedOut || !plans.kept(planId)) return children;
  return (
    <p className="planInviteNext__whatsapp planInviteNext__whatsapp--pending" role="status">
      This browser can no longer change this plan. Any link you sent still works.
    </p>
  );
}
