"use client";

import { useEffect, useRef } from "react";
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
