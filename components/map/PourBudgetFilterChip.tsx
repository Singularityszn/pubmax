"use client";

import { X } from "lucide-react";
import type { PourLaneId } from "@/lib/landingPourData";
import { formatPourBudgetChip } from "@/lib/pourBudgetFilter";
import "./pourBudgetFilterChip.css";

export default function PourBudgetFilterChip({ lane, maxPence, pricedCount, onClear }: {
  lane: PourLaneId;
  maxPence: number | null;
  pricedCount: number;
  onClear: () => void;
}) {
  if (maxPence === null) return null;
  return (
    <div className="pourBudgetFilterChipWrap">
      <button type="button" className="pourBudgetFilterChip" onClick={onClear} aria-label={`Clear ${formatPourBudgetChip(lane, maxPence)} filter. ${pricedCount.toLocaleString("en-GB")} priced matches`}>
        <span>{formatPourBudgetChip(lane, maxPence)}</span>
        <span className="pourBudgetFilterChipCount">{pricedCount.toLocaleString("en-GB")} priced</span>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
