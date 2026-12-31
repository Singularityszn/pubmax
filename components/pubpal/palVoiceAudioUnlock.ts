"use client";

import { useEffect, useState } from "react";

// Safari on an iPhone lets a page start sound only for a few seconds after a
// tap. The microphone prompt and the voice token often outlast that, and then
// the ElevenLabs SDK's contexts stay suspended and its player stays paused: no
// sound, and a call that never starts. What starts inside the tap keeps its
// permission, so the tap starts what the SDK needs and the SDK is given that.
// The SDK's own unlock context opens on touchstart, which Safari does not count
// as a tap, so the tap starts that one too.
// Measured on iOS 27: docs/PUB_PAL_SETUP.md#voice-audio-cues-and-routing.

/** The rate of the agent's microphone and voice audio. The SDK asks for a context at each one's rate. */
const VOICE_SAMPLE_RATE = 16_000;
const VOICE_CONTEXTS = 2;
const UNCLAIMED_MS = 30_000;
const SILENCED_AFTER_MS = 700;

let held: AudioContext[] = [];
let heldPlayer: HTMLAudioElement | null = null;
let claimed = false;
let lending = false;
let sdkUnlockContext: AudioContext | null = null;
let unclaimedTimer: number | null = null;
let installed: { AudioContext: typeof AudioContext; Audio: typeof Audio } | null = null;

function clearUnclaimedTimer(): void {
  if (unclaimedTimer !== null) window.clearTimeout(unclaimedTimer);
  unclaimedTimer = null;
}

/** Call this before the SDK loads. It hands the SDK the held audio, and otherwise changes nothing. */
export function installPalVoiceAudio(): void {
  if (typeof window === "undefined" || typeof window.AudioContext !== "function" || typeof window.Audio !== "function") return;
  if (installed?.AudioContext === window.AudioContext && installed.Audio === window.Audio) return;
  window.AudioContext = new Proxy(window.AudioContext, {
    construct(target, [options]: [AudioContextOptions?]) {
      // With no options, this is the SDK's unlock context. It replaces a held one, so it must be able to play.
      const unlock = options === undefined;
      const fits = lending || unlock
        ? held.findIndex((context) => context.state !== "closed" && (unlock || context.sampleRate === options.sampleRate)) : -1;
      const context = fits >= 0 ? held.splice(fits, 1)[0]! : new target(options);
      if (unlock) sdkUnlockContext = context;
      return context;
    },
  });
  window.Audio = new Proxy(window.Audio, {
    construct(target, [src]: [string?]) {
      const player = lending && src === undefined ? heldPlayer : null;
      if (player) heldPlayer = null;
      return player ?? new target(src);
    },
  });
  installed = { AudioContext: window.AudioContext, Audio: window.Audio };
}

/** Call this synchronously in the tap that asks for voice. */
export function holdPalVoiceAudio(): void {
  installPalVoiceAudio();
  // A second tap must not refill or time out the audio of a call that is starting.
  if (!installed || claimed) return;
  clearUnclaimedTimer();
  unclaimedTimer = window.setTimeout(releasePalVoiceAudio, UNCLAIMED_MS);
  try {
    for (let missing = VOICE_CONTEXTS - held.length; missing > 0; missing -= 1) {
      held.push(new window.AudioContext({ sampleRate: VOICE_SAMPLE_RATE }));
    }
    heldPlayer ??= new window.Audio();
    for (const context of [...held, sdkUnlockContext]) {
      if (context && context.state !== "closed") void context.resume().catch(() => {});
    }
    void heldPlayer.play()?.catch(() => {});
  } catch {
    releasePalVoiceAudio();
  }
}

/** The call has taken the tap, so the audio waits for the SDK or for the call's end. */
export function claimPalVoiceAudio(): void {
  clearUnclaimedTimer();
  claimed = true;
}

/** From here until release, the SDK is given the held audio when it opens its own. */
export function lendPalVoiceAudio(): void {
  lending = held.length > 0;
}

/** Startup is over or the call ended: close what the SDK did not take. It closes the rest,
 * and it can keep its unlock context for the next call, so the next tap still resumes that one. */
export function releasePalVoiceAudio(): void {
  clearUnclaimedTimer();
  claimed = false;
  lending = false;
  heldPlayer = null;
  const unused = held;
  held = [];
  for (const context of unused) if (context.state !== "closed") void context.close().catch(() => {});
}

/** The element the SDK plays the Pal through (MediaDeviceOutput in @elevenlabs/client). */
function palVoiceOutput(): HTMLAudioElement | null {
  return [...document.querySelectorAll<HTMLAudioElement>("body > audio")].find((audio) => audio.srcObject !== null) ?? null;
}

/** Call this in a tap: the browser allows the sound to start again there. */
export function resumePalVoiceOutput(): void {
  void palVoiceOutput()?.play().catch(() => {});
}

/**
 * True while a live call is playing to nobody: the phone refused or paused the
 * sound, for example after an alarm. Autoplay starts a moment after the call
 * connects, so only a pause that lasts counts.
 */
export function usePalVoiceSilenced(live: boolean): boolean {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const output = live ? palVoiceOutput() : null;
    if (!output) return;
    let timer: number | null = null;
    const read = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      if (output.paused) timer = window.setTimeout(() => setPaused(output.paused), SILENCED_AFTER_MS);
      else setPaused(false);
    };
    read();
    output.addEventListener("pause", read);
    output.addEventListener("playing", read);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      output.removeEventListener("pause", read);
      output.removeEventListener("playing", read);
      setPaused(false);
    };
  }, [live]);
  return live && paused;
}
