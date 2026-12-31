import { installPalVoiceAudio } from "@/components/pubpal/palVoiceAudioUnlock";

/** The audio must be in place before the ElevenLabs SDK loads. */
export function openPalVoiceSession() {
  installPalVoiceAudio();
  return import("@/components/pubpal/PubPalVoiceSession");
}
