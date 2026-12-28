"use client";

import type { Route } from "next";
import Link from "next/link";
import { type ReactNode, useState, useSyncExternalStore } from "react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { useGuestPlans } from "@/components/plan/useGuestPlans";
import { askToKeepGuestPlan, guestPlanLoginHref, readGuestPlanAskSnapshot, subscribeGuestPlanAsk } from "@/lib/guestPlanAsk";
import { keepGuestPlan } from "@/lib/guestPlanClaim";
import { putOffGuestPlanAsk } from "@/lib/guestPlanDevice";

function endDay(ends: number): string {
  return new Date(ends).toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short" });
}

/**
 * The account line under the link of a Plan saved with no account. A person
 * with no account is asked once the link is out, and "Not now" ends the ask
 * for this Plan. A signed-in person is asked before their account takes it.
 */
export default function GuestPlanInvitation({ planId }: { planId: string }) {
  const { signedIn, signedOut } = useViewerSession();
  const plan = useGuestPlans().find((kept) => kept.id === planId);
  const asked = useSyncExternalStore(subscribeGuestPlanAsk, readGuestPlanAskSnapshot, () => "") === planId;
  const [failed, setFailed] = useState(false);
  const [keeping, setKeeping] = useState(false);
  if (!plan) return null;
  // A sign-in that this line started is on its way to take the Plan, so it does not ask again.
  if (signedIn && !asked) {
    const keep = () => {
      setKeeping(true);
      void keepGuestPlan(planId).then((kept) => {
        setFailed(!kept);
        setKeeping(false);
      });
    };
    return (
      <p className="planInviteNext__ask" role={failed ? "status" : undefined}>
        <span>{failed ? "Couldn\u2019t keep this plan. Try again." : "Keep this plan with your account?"}</span>
        <span><button type="button" className="pressable" disabled={keeping} aria-busy={keeping} onClick={keep}>Keep it</button></span>
      </p>
    );
  }
  if (!signedOut || !plan.shared || plan.later) return null;
  return (
    <p className="planInviteNext__ask">
      <span>
        Only this browser can change this plan{plan.ends ? `, and its link stops working on ${endDay(plan.ends)}` : ""}. Sign in to keep it.
      </span>
      <span>
        <Link<string> href={guestPlanLoginHref(planId) as Route} prefetch={false} onClick={() => askToKeepGuestPlan(planId)}>Sign in</Link>
        <button type="button" className="pressable" onClick={() => putOffGuestPlanAsk(planId)}>Not now</button>
      </span>
    </p>
  );
}

/** Says so when this browser saved the Plan with no account and no longer holds its seat. Anyone else gets `children`. */
export function GuestPlanKeyLost({ planId, children }: { planId: string; children: ReactNode }) {
  const { signedOut } = useViewerSession();
  const kept = useGuestPlans().some((plan) => plan.id === planId);
  if (!signedOut || !kept) return children;
  return (
    <p className="planInviteNext__whatsapp planInviteNext__whatsapp--pending" role="status">
      This browser can no longer change this plan. Any link you sent still works.
    </p>
  );
}
