"use client";

import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";

import MapDoorLink from "@/components/nav/MapDoorLink";
import Screen from "@/components/ui/screen";
import { readFirstRunCompanion } from "@/lib/firstRunTour";
import { linkedPalDraft, PAL_ASK_LIMIT } from "@/lib/palNightAsk";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import { usePhoneLayout } from "@/lib/usePhoneLayout";
import { PalNightChoices, PalNightField } from "./PalNightAsk";
import PalPortrait from "./PalPortrait";
import { PubPalMascot } from "./PubPalMascot";
import "./palSignInGate.css";

/**
 * A linked ask also comes back as an unsent draft after sign-in.
 */
function startedQuestion(): string {
  const url = new URL(window.location.href);
  const started = linkedPalDraft(url) ?? url.searchParams.get("ask")?.trim() ?? "";
  return started.length <= PAL_ASK_LIMIT ? started : "";
}

const noSubscription = () => () => {};

/**
 * Pal answers from an account. A signed-out visitor writes the night here, and
 * it waits in the chat as an unsent draft after sign-in.
 * Inside the Pal sheet it is a section of the sheet, and Not now closes the sheet.
 */
export default function PalSignInGate({ onDismiss }: { onDismiss?: () => void }) {
  const router = useRouter();
  const started = useSyncExternalStore(noSubscription, startedQuestion, () => "");
  const chosen = useSyncExternalStore(noSubscription, () => readFirstRunCompanion(), () => null);
  const phone = usePhoneLayout();
  const [typed, setTyped] = useState<string | null>(null);
  const ask = typed ?? started;
  const draft = ask.trim();
  const returnTo = draft ? `/pal/chat?${new URLSearchParams({ draft })}` : "/pal/chat";
  const signInHref = `/login?mode=signin&from=${encodeURIComponent(returnTo)}` as Route;
  // Back from sign-in finds the words still in the box.
  const keepDraft = () => {
    if (!draft) return;
    window.history.replaceState(null, "", `${window.location.pathname}?${new URLSearchParams({ draft })}`);
  };
  const species = chosen ?? DEFAULT_PAL_DRAFT.appearance.species;
  return (
    <Screen
      as={onDismiss ? "div" : "main"}
      id={onDismiss ? undefined : "main"}
      headingLevel={onDismiss ? 2 : 1}
      className="palSignInGate"
      title="Pub Pal"
      titleId="pal-sign-in-title"
      lede="Sign in to plan with Pub Pal."
      answer={
        <div className="palSignInAsk">
          <PalNightField
            ask={ask}
            onAsk={setTyped}
            label="Your night"
            onSend={() => {
              if (!draft) return;
              keepDraft();
              router.push<string>(signInHref);
            }}
          />
          <PalNightChoices ask={ask} onAsk={setTyped} />
          {draft ? <p role="status">We&apos;ll keep this until you sign in.</p> : null}
        </div>
      }
      primary={<Link<string> prefetch={false} href={signInHref} onClick={keepDraft}>Sign in</Link>}
      primaryShape="pill"
      secondary={onDismiss
        ? <button type="button" onClick={onDismiss}>Not now</button>
        : <MapDoorLink>Back to the map</MapDoorLink>}
    >
      <div className="palSignInGatePortrait">
        {onDismiss
          ? <PubPalMascot species={species} size={phone ? 80 : 128} circular priority />
          : <PalPortrait appearance={{ ...DEFAULT_PAL_DRAFT.appearance, species }} name="Pub Pal" state="noticing" />}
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
      title={unavailable ? "Couldn't check your account." : "Checking your account…"}
      titleId="pal-chat-checking-title"
      primary={unavailable
        ? <button type="button" onClick={retry}>Try again</button>
        : undefined}
      primaryShape="pill"
      secondary={<MapDoorLink>Back to the map</MapDoorLink>}
    />
  );
}
