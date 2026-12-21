import type { ComponentType, MouseEvent } from "react";
import { RotateCw } from "lucide-react";

import type { NearMeUpdate } from "@/components/nearme/useNearMeLocate";
import { ReadyButton } from "@/components/ui/ready-button";
import { nearMeUpdateMessage } from "@/lib/nearMeLocation";

export function nearMeUpdateLine(update: NearMeUpdate): string {
  if (update === null) return "";
  return update === "waiting" ? "Updating location…" : nearMeUpdateMessage(update === "denied" ? "denied" : "position");
}

const showNote = (note: HTMLParagraphElement | null) => note?.scrollIntoView?.({ block: "nearest" });

/**
 * Why the answer above is still the old one. The host's status line says it aloud.
 * It goes after the button, so the button that was pressed stays under the finger.
 */
export function NearMeUpdateNote({ update }: { update: NearMeUpdate }) {
  return update && update !== "waiting" ? <p ref={showNote} className="nmnUpdateNote">{nearMeUpdateLine(update)}</p> : null;
}

/** The ask that keeps the answer above it. It holds focus while the device looks. */
export default function NearMeUpdateButton({ label, icon: Icon = RotateCw, update, onPress }: {
  label: string;
  icon?: ComponentType<{ size: number; "aria-hidden": "true" }>;
  update: NearMeUpdate;
  onPress: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const waiting = update === "waiting";
  return (
    <ReadyButton type="button" className="nmnRetry nmnRetryGhost" aria-disabled={waiting}
      onClick={(event) => { if (!waiting) onPress(event); }}>
      <Icon size={16} aria-hidden="true" /> {waiting ? "Updating…" : label}
    </ReadyButton>
  );
}
