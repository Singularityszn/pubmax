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
    : readStatus === "degraded" ? "Couldn't load prices" : "Loading prices…";
  return (
    <div className="pourBudgetFilterChipWrap">
      <Chip aria-pressed="true" onClick={onClear} aria-label={`Clear ${formatPourBudgetChip(lane, maxPence)} filter`}>
        <span>{formatPourBudgetChip(lane, maxPence)}</span>
        <X size={16} aria-hidden="true" />
      </Chip>
      <span role="status" className="sr-only">{statusLabel}</span>
      {lane !== "beer" && onRetry && readStatus === "degraded" ? (
        <Button type="button" variant="secondary" onClick={onRetry} aria-label="Try again to load drink prices">Retry</Button>
      ) : null}
    </div>
  );
}
