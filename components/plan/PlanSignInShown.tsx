"use client";

import { useEffect, useRef } from "react";
import { PLAN_ACTION_RETURN_PARAM, safePlanActionReturnTo } from "@/lib/planSignIn";
import { isComparisonVotePath } from "@/lib/planAccountGate";
import { trackEvent } from "@/lib/analytics";

/** Count the mounted prompt once, independently of provider attempts. */
export default function PlanSignInShown() {
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    trackEvent("plan_sign_in_shown");
  }, []);
  return null;
}

function isPlanLogin(from: string | null): boolean {
  if (!from || isComparisonVotePath(from)) return false;
  // A plain planner or shortlist return carries no Save token. A return
  // claiming a Save or Send action still has to pass its stricter validator.
  if (from === "/plan" || from.startsWith("/plan?")) {
    const params = new URL(from, "https://pubmax.invalid").searchParams;
    if (!params.has(PLAN_ACTION_RETURN_PARAM)) return true;
  }
  return safePlanActionReturnTo(from) !== null;
}

export function PlanLoginShown({ from }: { from: string | null }) {
  return isPlanLogin(from) ? <PlanSignInShown /> : null;
}
