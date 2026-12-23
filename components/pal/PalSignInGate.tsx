"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { Check, Plus } from "lucide-react";

import MapDoorLink from "@/components/nav/MapDoorLink";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import { usePhoneLayout } from "@/lib/usePhoneLayout";
import PalPortrait from "./PalPortrait";
import { PubPalMascot } from "./PubPalMascot";
import "./palSignInGate.css";

/**
 * A linked ask also comes back as an unsent draft after sign-in.
 */
function startedQuestion(search: string): string {
  const params = new URLSearchParams(search);
  const started = (params.get("draft") ?? params.get("ask") ?? "").trim();
  return started.length <= 500 ? started : "";
}

const EXAMPLE = "Can we do three pubs in Soho for £20 each, with short walks between them?";
const noSubscription = () => () => {};

/**
 * Pal answers from an account, so a signed-out visitor meets this before any input.
 * Inside the Pal sheet it is a section of the sheet, and Not now closes the sheet.
 */
export default function PalSignInGate({ onDismiss }: { onDismiss?: () => void }) {
  const search = useSyncExternalStore(noSubscription, () => window.location.search, () => "");
  const phone = usePhoneLayout();
  const [exampleSelected, setExampleSelected] = useState(false);
  const started = startedQuestion(search);
  const draft = started || (exampleSelected ? EXAMPLE : "");
  const returnTo = draft ? `/pal/chat?${new URLSearchParams({ draft })}` : "/pal/chat";
  return (
    <Screen
      as={onDismiss ? "div" : "main"}
      id={onDismiss ? undefined : "main"}
      headingLevel={onDismiss ? 2 : 1}
      className="palSignInGate"
      title="Sign in to ask Pal"
      titleId="pal-sign-in-title"
      lede="Pal plans a crawl from listed prices."
      answer={!onDismiss || phone || exampleSelected ? (
        <div className="palSignInPreview" data-picked={!started && exampleSelected}>
          {!started ? (
            <>
              {!phone ? <p>Try asking</p> : null}
              <blockquote>“{EXAMPLE}”</blockquote>
              <Button
                type="button"
                variant="secondary"
                size={phone ? undefined : "sm"}
                shape="pill"
                aria-pressed={exampleSelected}
                onClick={() => setExampleSelected((chosen) => !chosen)}
              >
                {exampleSelected ? <Check size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
                {phone ? (exampleSelected ? "Draft selected" : "Use this draft after sign-in") : "Use as a draft after sign-in"}
              </Button>
            </>
          ) : (
            <p>Your question will open as a draft. You can edit it before sending.</p>
          )}
        </div>
      ) : null}
      primary={<Link prefetch={false} href={`/login?mode=signin&from=${encodeURIComponent(returnTo)}`}>Sign in</Link>}
      primaryShape="pill"
      secondary={onDismiss
        ? <button type="button" onClick={onDismiss}>Not now</button>
        : <MapDoorLink>Back to the map</MapDoorLink>}
    >
      <div className="palSignInGatePortrait">
        {onDismiss
          ? <PubPalMascot size={phone ? 80 : 128} circular priority />
          : <PalPortrait appearance={DEFAULT_PAL_DRAFT.appearance} name="Pub Pal" state="noticing" />}
      </div>
    </Screen>
  );
}

/**
 * The neutral wait before Pal knows who is asking. No input and no sign-in
 * claim: either would be a guess, and the guess used to flash and then be
 * replaced by the gate above.
 */
export function PalCheckingGate({ unavailable, retry }: { unavailable: boolean; retry: () => void }) {
  return (
    <Screen
      as="main"
      id="main"
      className="palChat"
      title={unavailable ? "We couldn't check your account." : "Checking your account…"}
      titleId="pal-chat-checking-title"
      primary={unavailable
        ? <button type="button" onClick={retry}>Try again</button>
        : undefined}
      primaryShape="pill"
      secondary={<MapDoorLink>Back to the map</MapDoorLink>}
    />
  );
}
