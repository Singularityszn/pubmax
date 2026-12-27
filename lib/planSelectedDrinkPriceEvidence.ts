import { formatMoneyPence, currencyForVenueId } from "@/lib/formatGbp";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { planCommunityCategory, type PlanDrink } from "@/lib/planDrinkServing";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { categoryLabel, isDrinkCategory, type DrinkCategory } from "@/lib/drinks";

export type SelectedDrinkPriceEvidence = {
  category: DrinkCategory;
  pence: number;
  serving: null;
  source: "community";
  reportedAt: string;
};

export function cleanSelectedDrinkPriceEvidence(value: unknown): SelectedDrinkPriceEvidence | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isDrinkCategory(row.category) || row.category === "beer" || row.source !== "community"
    || row.serving !== null || !Number.isSafeInteger(row.pence) || (row.pence as number) <= 0
    || (row.pence as number) > 100_000 || typeof row.reportedAt !== "string") return null;
  const time = Date.parse(row.reportedAt);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== row.reportedAt) return null;
  return {
    category: row.category,
    pence: row.pence as number,
    serving: null,
    source: "community",
    reportedAt: row.reportedAt,
  };
}

export function selectedDrinkPriceEvidenceForPrice(
  price: MapLensPrice | null | undefined,
  context: PlanDrink,
): SelectedDrinkPriceEvidence | null {
  const category = planCommunityCategory(context);
  if (!category || price?.category !== category || price.source !== "community"
    || !Number.isFinite(price.priceGbp) || price.priceGbp <= 0
    || typeof price.submittedAt !== "number" || !Number.isFinite(price.submittedAt)) return null;
  const reportedAt = new Date(price.submittedAt);
  if (!Number.isFinite(reportedAt.getTime())) return null;
  return cleanSelectedDrinkPriceEvidence({
    category, pence: Math.round(price.priceGbp * 100),
    serving: null, source: "community", reportedAt: reportedAt.toISOString(),
  });
}

export function selectedDrinkReportDate(evidence: SelectedDrinkPriceEvidence): string {
  return `Reported ${formatObservedDate(new Date(evidence.reportedAt))}`;
}

export function selectedDrinkPriceDescription(evidence: SelectedDrinkPriceEvidence | undefined, venueId = ""): string | null {
  if (!evidence) return null;
  return `${categoryLabel(evidence.category)} ${formatMoneyPence(evidence.pence, currencyForVenueId(venueId))}. ${selectedDrinkReportDate(evidence)}.`;
}
