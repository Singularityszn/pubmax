"use client";

import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { X } from "lucide-react";
import type { PourLaneId } from "@/lib/landingPourData";
import { budgetLabel } from "@/lib/drinkBudgetChoices";
import type { PriceCurrency } from "@/lib/formatGbp";
import { formatPourBudgetChip } from "@/lib/pourBudgetFilter";
import "./pourBudgetFilterChip.css";

export default function PourBudgetFilterChip({ lane, maxPence, currency, readStatus = "ready", onRetry, onClear }: {
  lane: PourLaneId;
  currency?: PriceCurrency;
  maxPence: number | null;
  onRetry?: () => void;
  readStatus?: "idle" | "loading" | "ready" | "degraded";
  onClear: () => void;
}) {
  if (maxPence === null) return null;
  const label = currency === "EUR" ? budgetLabel(maxPence, currency) : formatPourBudgetChip(lane, maxPence);
  const statusLabel = readStatus === "ready" ? ""
    : readStatus === "degraded" ? "Couldn't load prices" : "Loading prices…";
  return (
    <div className="pourBudgetFilterChipWrap">
      <Chip aria-pressed="true" onClick={onClear} aria-label={`Clear ${label} filter`}>
        <span>{label}</span>
        <X size={16} aria-hidden="true" />
      </Chip>
      <span role="status" className="sr-only">{statusLabel}</span>
      {lane !== "beer" && onRetry && readStatus === "degraded" ? (
        <Button type="button" variant="secondary" onClick={onRetry} aria-label="Retry loading drink prices">Retry</Button>
      ) : null}
    </div>
  );
}
