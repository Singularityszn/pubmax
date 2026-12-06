"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

import Screen from "@/components/ui/screen";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import PalPortrait from "./PalPortrait";
import "./palSignInGate.css";

/**
 * Where sign-in returns a signed-out visitor: the chat, holding any question
 * they had started (a search hand-off or a linked ask) as an unsent draft.
 */
function palSignInReturn(search: string): string {
  const params = new URLSearchParams(search);
  const started = (params.get("draft") ?? params.get("ask") ?? "").trim();
  if (!started || started.length > 500) return "/pal/chat";
  return `/pal/chat?${new URLSearchParams({ draft: started })}`;
}

const noSubscription = () => () => {};

/** Pal answers from an account, so a signed-out visitor meets this before any input. */
export default function PalSignInGate() {
  const search = useSyncExternalStore(noSubscription, () => window.location.search, () => "");
  const returnTo = palSignInReturn(search);
  return (
    <Screen
      as="main"
      id="main"
      className="palSignInGate"
      title="Sign in to ask Pal"
      titleId="pal-sign-in-title"
      lede="Pal plans a crawl from real drinker prices."
      primary={<Link prefetch={false} href={`/login?mode=signin&from=${encodeURIComponent(returnTo)}`}>Sign in</Link>}
      secondary={<Link prefetch={false} href="/map">Back to the map</Link>}
    >
      <div className="palSignInGatePortrait">
        <PalPortrait appearance={DEFAULT_PAL_DRAFT.appearance} name="Pub Pal" state="noticing" />
      </div>
    </Screen>
  );
}
