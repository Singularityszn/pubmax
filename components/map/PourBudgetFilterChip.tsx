"use client";

import { X } from "lucide-react";
import type { PourLaneId } from "@/lib/landingPourData";
import { formatPourBudgetChip } from "@/lib/pourBudgetFilter";
import "./pourBudgetFilterChip.css";

export default function PourBudgetFilterChip({ lane, maxPence, onClear }: {
  lane: PourLaneId;
  maxPence: number | null;
  onClear: () => void;
}) {
  if (maxPence === null) return null;
  return (
    <div className="pourBudgetFilterChipWrap">
      <button type="button" className="pourBudgetFilterChip" onClick={onClear} aria-label={`Clear ${formatPourBudgetChip(lane, maxPence)} filter`}>
        <span>{formatPourBudgetChip(lane, maxPence)}</span>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
