import { resolveElevenLabsVoiceForPal, type PalVoiceSelection } from "@/lib/palElevenLabsVoice";
import type { PubPal } from "@/lib/pubPal";
import { palOpeningMessage, type PalOpeningContext } from "@/lib/palOpening";


/** Persona reaches voice as the greeting and the voice id. Neither touches the system prompt. */
export type PalVoiceOverrides = {
  voiceId: string | null;
  /** Presentation metadata only. Older grants can omit it. */
  voiceSource?: PalVoiceSelection["voiceSource"];
  /** Presentation metadata. See PalVoiceSelection.pickedVoiceMissing. Older grants can omit it. */
  pickedVoiceMissing?: boolean;
  firstMessage: string;
};

export function buildPalVoiceOverrides(pal: PubPal, context?: { taste: import("@/lib/palTaste").PalTaste | null; memories?: PalOpeningContext["memories"] }): PalVoiceOverrides {
  return {
    ...resolveElevenLabsVoiceForPal(pal),
    firstMessage: palOpeningMessage(pal.name, context ? { ...context, memories: context.memories === undefined ? [] : context.memories } : undefined),
  };
}
