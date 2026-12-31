import type PubPalVoiceSession from "@/components/pubpal/PubPalVoiceSession";

export type PalVoiceSessionComponent = typeof PubPalVoiceSession;

let loading: Promise<PalVoiceSessionComponent> | null = null;

/**
 * The voice call's code, with the ElevenLabs SDK. Fetched once, on the first
 * sign the person wants voice. A failed fetch is forgotten, so the next tap
 * fetches it again.
 */
export function loadPalVoiceSession(): Promise<PalVoiceSessionComponent> {
  // The audio is in place before the SDK loads. Every page holds this file, so it only points at both.
  loading ??= import("@/components/pubpal/palVoiceAudioUnlock").then((audio) => {
    audio.installPalVoiceAudio();
    return import("@/components/pubpal/PubPalVoiceSession");
  }).then(
    (module) => module.default,
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}
