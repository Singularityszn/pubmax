import "server-only";

import { planCommunityCategory, type PlanDrink } from "@/lib/planDrinkServing";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import type { CommunityPrice } from "@/lib/communityPrice";
import { readCommunityPriceCategoryIndex, readCommunityPricesWithStatus } from "@/lib/communityPriceStore";
import { trustedDrinkLensPrices } from "@/lib/mapExperienceLens";
import { cleanNightContext } from "@/lib/nightPlanning";
import type { PlanStopTarget } from "@/lib/planRoute";
import type { PlanStopDTO } from "@/lib/plan";
import { cleanSelectedDrinkPriceEvidence, selectedDrinkPriceEvidenceForPrice, type SelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";

type PricedPlanStopTarget = PlanStopTarget & { selectedDrinkPriceEvidence?: SelectedDrinkPriceEvidence };

function canonicalPriceRow(row: CommunityPrice): CommunityPrice {
  const venueId = canonicalBundledVenueId(row.venueId);
  return venueId === row.venueId ? row : { ...row, venueId };
}

function withoutSelectedDrinkEvidence(stop: PlanStopDTO): PlanStopDTO {
  const copy = { ...stop };
  delete copy.selectedDrinkPriceEvidence;
  return copy;
}

/** Keep a saved claim only while the current public price still supports it. */
export async function revalidateSavedDrinkEvidence(stops: readonly PlanStopDTO[], context?: PlanDrink | null): Promise<PlanStopDTO[]> {
  if (context?.drinkServing) return stops.map(withoutSelectedDrinkEvidence);
  const categories = [...new Set(stops.flatMap((stop) => stop.selectedDrinkPriceEvidence ? [stop.selectedDrinkPriceEvidence.category] : []))];
  if (categories.length === 0) return [...stops];
  try {
    const now = Date.now();
    const ids = [...new Set(stops.filter((stop) => stop.selectedDrinkPriceEvidence).map((stop) => canonicalBundledVenueId(stop.venueId)))];
    const reads = await Promise.all(ids.map((id) => readCommunityPricesWithStatus(id, now)));
    const rowsByVenue = new Map(ids.map((id, index) => {
      const read = reads[index];
      return [id, !read || read.degraded ? [] : read.prices.map(canonicalPriceRow)] as const;
    }));
    const trusted = new Map(categories.map((category) => [category, trustedDrinkLensPrices(rowsByVenue, category)]));
    return stops.map((stop) => {
      const evidence = stop.selectedDrinkPriceEvidence;
      if (!evidence) return stop;
      const price = trusted.get(evidence.category)?.get(canonicalBundledVenueId(stop.venueId));
      const current = selectedDrinkPriceEvidenceForPrice(price, { drinkCategory: evidence.category, zeroProof: false });
      if (current && current.pence === evidence.pence && current.reportedAt === evidence.reportedAt) return stop;
      return withoutSelectedDrinkEvidence(stop);
    });
  } catch {
    return stops.map(withoutSelectedDrinkEvidence);
  }
}

/** Resolve a submitted display hint against current, trusted server price rows. */
export async function resolvePlanSelectedDrinkPriceEvidence(
  stops: readonly PlanStopTarget[],
  submitted: readonly unknown[],
  rawContext: unknown,
): Promise<PricedPlanStopTarget[]> {
  const targets = stops.map(({ venueId, venueName }) => ({ venueId, venueName }));
  const context = cleanNightContext(rawContext);
  const category = planCommunityCategory(context);
  if (!category) return targets;
  const requested = submitted.map((raw) => cleanSelectedDrinkPriceEvidence(
    raw && typeof raw === "object" ? (raw as Record<string, unknown>).selectedDrinkPriceEvidence : null,
  ));
  if (!requested.some((evidence) => evidence?.category === category)) return targets;

  const now = Date.now();
  try {
    const index = await readCommunityPriceCategoryIndex([category], now);
    if (index.degraded || index.truncated) return targets;
    const rowsByVenue = new Map<string, typeof index.prices>();
    for (const price of index.prices) {
      const row = canonicalPriceRow(price);
      const rows = rowsByVenue.get(row.venueId) ?? [];
      rowsByVenue.set(row.venueId, [...rows, row]);
    }
    const trusted = trustedDrinkLensPrices(rowsByVenue, category);
    return targets.map((stop, position) => {
      const hint = requested[position];
      const price = trusted.get(canonicalBundledVenueId(stop.venueId));
      if (!hint || hint.category !== category || !price || price.source !== "community"
        || typeof price.submittedAt !== "number") return { ...stop };
      const serverEvidence = selectedDrinkPriceEvidenceForPrice(price, context!);
      return serverEvidence && serverEvidence.pence === hint.pence && serverEvidence.reportedAt === hint.reportedAt
        ? { ...stop, selectedDrinkPriceEvidence: serverEvidence }
        : { ...stop };
    });
  } catch {
    return targets;
  }
}
