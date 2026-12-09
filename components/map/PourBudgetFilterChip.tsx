"use client";

import { Chip } from "@/components/ui/chip";
import { X } from "lucide-react";
import type { PourLaneId } from "@/lib/landingPourData";
import { formatPourBudgetChip } from "@/lib/pourBudgetFilter";
import "./pourBudgetFilterChip.css";

export default function PourBudgetFilterChip({ lane, maxPence, pricedCount, readStatus = "ready", onClear }: {
  lane: PourLaneId;
  maxPence: number | null;
  pricedCount: number;
  readStatus?: "idle" | "loading" | "ready" | "degraded";
  onClear: () => void;
}) {
  if (maxPence === null) return null;
  const countLabel = readStatus === "ready" ? `${pricedCount.toLocaleString("en-GB")} priced here`
    : readStatus === "degraded" ? "Prices unavailable" : "Loading prices…";
  return (
    <div className="pourBudgetFilterChipWrap">
      <Chip aria-pressed="true" onClick={onClear} aria-label={`Clear ${formatPourBudgetChip(lane, maxPence)} filter. ${countLabel}`}>
        <span>{formatPourBudgetChip(lane, maxPence)}</span>
        <span className="pourBudgetFilterChipCount">{countLabel}</span>
        <X size={16} aria-hidden="true" />
      </Chip>
    </div>
  );
}
