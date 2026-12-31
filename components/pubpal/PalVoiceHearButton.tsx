import { Volume2 } from "lucide-react";

import { resumePalVoiceOutput } from "@/components/pubpal/palVoiceAudioUnlock";

export default function PalVoiceHearButton({ palName }: { palName: string }) {
  return (
    <button type="button" onClick={resumePalVoiceOutput}>
      <Volume2 size={16} aria-hidden="true" /> Hear {palName}
    </button>
  );
}
