"use client";

import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import MapDoorLink from "@/components/nav/MapDoorLink";
import { Button } from "@/components/ui/button";

const PAL_SIGN_IN_AGAIN_LINE = "Your sign-in has ended. Sign in again so Pal can answer. Your question's still in the box.";

function palSignInHref(retryQuery?: string): Route {
  const from = retryQuery ? `/pal/chat?draft=${encodeURIComponent(retryQuery)}` : "/pal/chat";
  return `/login?mode=signin&from=${encodeURIComponent(from)}` as Route;
}

/**
 * Pal answered "sign in". Signed out, that is a plain door. Signed in, the
 * server has refused the session this device still holds, so the way on is to
 * drop that session and sign in again, and the way out is the map. A 401 while
 * the session is still loading is neither, so nothing shows until it answers.
 */
export default function PalSignInNeeded({ message, retryQuery }: { message: string; retryQuery?: string }) {
  const viewer = useViewerSession();
  const { signOut } = useAuth();
  const [leaving, setLeaving] = useState(false);
  const href = palSignInHref(retryQuery);
  if (!viewer.signedIn) {
    return (
      <p className="palChatBubble palChatBubble--error" role="alert">
        {message}
        {viewer.signedOut ? <>{" "}<Link<string> prefetch={false} className="palGlanceExit" href={href}>Sign in</Link></> : null}
      </p>
    );
  }
  const signInAgain = async () => {
    setLeaving(true);
    try { await signOut("refused-session"); }
    finally { window.location.assign(href); }
  };
  return (
    <>
      <p className="palChatBubble palChatBubble--error" role="alert">{PAL_SIGN_IN_AGAIN_LINE}</p>
      <div className="palChatSignInAgain">
        <Button type="button" disabled={leaving} onClick={() => void signInAgain()}>Sign in again</Button>
        <MapDoorLink className="palGlanceExit">Back to the map</MapDoorLink>
      </div>
    </>
  );
}
