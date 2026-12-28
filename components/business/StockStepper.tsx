import { ICON_SIZE } from "@/lib/iconScale";
import { Minus, Plus } from "lucide-react";

import { IconButton } from "@/components/ui/icon-button";

/** The one way to enter packs on the Stock screen: a figure between a minus and a plus, sized for a wet thumb. */
export default function StockStepper({ label, value, fewer, more, atFloor, atCeiling = false, onStep }: {
  label: string; value: string; fewer: string; more: string; atFloor: boolean; atCeiling?: boolean; onStep: (by: 1 | -1) => void;
}) {
  return (
    <div className="businessStepper">
      <span>{label}</span>
      <IconButton type="button" size="large" aria-label={fewer} disabled={atFloor} onClick={() => onStep(-1)}><Minus size={ICON_SIZE.control} aria-hidden="true" /></IconButton>
      <output aria-live="polite">{value}</output>
      <IconButton type="button" size="large" aria-label={more} disabled={atCeiling} onClick={() => onStep(1)}><Plus size={ICON_SIZE.control} aria-hidden="true" /></IconButton>
    </div>
  );
}
