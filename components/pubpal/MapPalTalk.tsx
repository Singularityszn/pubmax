"use client";

import { useEffect, useSyncExternalStore } from "react";
import Link from "next/link";

import type { useOwnPal } from "@/components/pal/useOwnPal";
import { trackEvent } from "@/lib/analytics";
import type { palGenomeFor } from "@/lib/palGenome";
import { readPalVoiceHost, requestPalVoiceStart, resumePalVoiceStart, subscribePalVoiceHost } from "@/lib/palVoiceHost";
import { PubPalAvatar } from "./PubPalAvatar";
import { holdPalVoiceAudio } from "./palVoiceAudioUnlock";
import { playPalVoiceSound } from "./palVoiceSounds";
import { usePalVoiceAvailability } from "./usePalVoiceAvailability";

const PAL_SUMMON_WARMING_LINE = "Warming up voice";
const PAL_SUMMON_LOAD_FAILED_LINE = "Voice didn't load. Tap again.";

const readVoiceTap = () => {
  const host = readPalVoiceHost();
  return host.loadFailed ? "failed" : host.startPending ? host.startOwner : null;
};
const noVoiceTap = () => null;

/**
 * On the map, a tap starts voice where the person is, and the call draws as
 * the voice bar. A tap never leaves the map while the deployment's voice
 * answer is still coming. An unavailable
 * answer, a failed probe, or a timeout keeps the link to the Pal page.
 */
export default function MapPalTalk({ ownerId, pal, genome, cheer, line }: {
  ownerId: string;
  pal: NonNullable<ReturnType<typeof useOwnPal>>;
  genome: ReturnType<typeof palGenomeFor> | undefined;
  cheer: boolean;
  line: string;
}) {
  const availability = usePalVoiceAvailability();
  // Until the voice bar draws, the chip says the tap was taken, or that it failed.
  const tap = useSyncExternalStore(subscribePalVoiceHost, readVoiceTap, noVoiceTap);
  useEffect(() => {
    if (availability === "available") {
      resumePalVoiceStart(ownerId, { palName: pal.name, appearance: pal.appearance, genome });
    }
  }, [availability, ownerId, pal.name, pal.appearance, genome]);
  const said = tap === "failed" ? PAL_SUMMON_LOAD_FAILED_LINE : tap === ownerId ? PAL_SUMMON_WARMING_LINE : line;
  const face = <PubPalAvatar appearance={pal.appearance} name={pal.name} compact genome={genome}/>;
  const words = <span><strong>{pal.name}</strong><small role="status">{said}</small></span>;
  const className = cheer ? "palSummon isCheering" : "palSummon";
  if (availability === "unavailable") {
    return <Link className={className} href="/pal" prefetch={false} aria-label={`Summon ${pal.name}, your Pub Pal`}
      onClick={() => trackEvent("pub_pal_summoned", { surface: "map" })}>{face}{words}</Link>;
  }
  return <button type="button" className={className} aria-label={`Talk to ${pal.name}, your Pub Pal`}
    aria-busy={tap === ownerId}
    onClick={() => {
      trackEvent("pub_pal_summoned", { surface: "map" });
      holdPalVoiceAudio();
      const stopStartChime = playPalVoiceSound("start");
      requestPalVoiceStart(ownerId, { palName: pal.name, appearance: pal.appearance, genome }, stopStartChime);
    }}>{face}{words}</button>;
}
