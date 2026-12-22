"use client";

import { useEffect, useRef } from "react";

import { trackEvent } from "@/lib/analytics";
import type { SignInAsk } from "@/lib/signInAsk";

/** Counts one ask that a person saw, apart from any attempt to answer it. */
export default function SignInAskShown({ ask }: { ask: SignInAsk }): null {
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    trackEvent("sign_in_ask_shown", { signInAsk: ask });
  }, [ask]);
  return null;
}
