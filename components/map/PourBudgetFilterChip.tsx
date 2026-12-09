"use client";

import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { X } from "lucide-react";
import type { PourLaneId } from "@/lib/landingPourData";
import { formatPourBudgetChip } from "@/lib/pourBudgetFilter";
import "./pourBudgetFilterChip.css";

export default function PourBudgetFilterChip({ lane, maxPence, readStatus = "ready", onRetry, onClear }: {
  lane: PourLaneId;
  maxPence: number | null;
  onRetry?: () => void;
  readStatus?: "idle" | "loading" | "ready" | "degraded";
  onClear: () => void;
}) {
  if (maxPence === null) return null;
  const statusLabel = readStatus === "ready" ? ""
    : readStatus === "degraded" ? "Prices unavailable" : "Loading prices…";
  return (
    <div className="pourBudgetFilterChipWrap">
      <Chip aria-pressed="true" onClick={onClear} aria-label={`Clear ${formatPourBudgetChip(lane, maxPence)} filter. ${statusLabel}`}>
        <span>{formatPourBudgetChip(lane, maxPence)}</span>
        {statusLabel ? <span role="status" className="pourBudgetFilterChipStatus">{statusLabel}</span> : null}
        <X size={16} aria-hidden="true" />
      </Chip>
      {readStatus === "degraded" && onRetry ? <Button type="button" variant="secondary" onClick={onRetry} aria-label="Retry listed drink prices">Retry</Button> : null}
    </div>
  );
}
