import { planDisplayTitle } from "@/lib/planTitles";
import { cleanPlanUsualDrink } from "@/lib/planUsualDrink";
import type { CrewMemberDTO, CrewPresenceStatus } from "@/lib/crew";
import { cleanEndingSelection, type CrawlEnding, type PlanCompletionDTO, type PlanDTO, type PlannedNightStatus, type PlanStopDTO } from "@/lib/plan";
import { cleanSelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";

type Row = Record<string, unknown>;

export function planFromRow(row: Row): PlanDTO {
  return {
    id: String(row.id),
    title: planDisplayTitle(String(row.title ?? "")),
    startTime: String(row.start_time),
    createdAt: String(row.created_at),
    routeRevision: Number(row.route_revision ?? 1),
    status: (row.status as PlannedNightStatus) ?? "draft",
    anchorVenueId: typeof row.anchor_venue_id === "string" ? row.anchor_venue_id : null,
    anchorSource: typeof row.anchor_source === "string" ? row.anchor_source as PlanDTO["anchorSource"] : null,
    outcome: typeof row.plan_outcome === "string" ? row.plan_outcome as PlanDTO["outcome"] : null,
    routeReadyAt: typeof row.route_ready_at === "string" ? row.route_ready_at : null,
  };
}

export function stopFromRow(row: Row): PlanStopDTO {
  const selectedDrinkPriceEvidence = cleanSelectedDrinkPriceEvidence(row.selected_drink_price_evidence);
  return {
    venueId: String(row.venue_id),
    venueName: String(row.venue_name),
    position: Number(row.position),
    ...(selectedDrinkPriceEvidence ? { selectedDrinkPriceEvidence } : {}),
  };
}

export function completionFromRow(row: Row): PlanCompletionDTO {
  const snapshot = Array.isArray(row.route_snapshot) ? row.route_snapshot : [];
  return {
    id: String(row.id),
    planId: String(row.plan_id),
    ending: row.ending as CrawlEnding,
    terminalVenueId: typeof row.terminal_venue_id === "string" ? row.terminal_venue_id : null,
    endingSelection: cleanEndingSelection(row.ending_selection, row.ending as CrawlEnding),
    finalPintDropId: typeof row.final_pint_drop_id === "string" ? row.final_pint_drop_id : null,
    routeRevision: Number(row.route_revision ?? 1),
    routeSnapshot: snapshot.map((stop) => stopFromRow({
      venue_id: (stop as Record<string, unknown>).venueId,
      venue_name: (stop as Record<string, unknown>).venueName,
      position: (stop as Record<string, unknown>).position,
      selected_drink_price_evidence: (stop as Record<string, unknown>).selectedDrinkPriceEvidence,
    })).sort((a, b) => a.position - b.position),
    qualifyingArrival:
      typeof row.qualifying_arrival_action_id === "string"
      && typeof row.qualifying_arrival_stop_position === "number"
      && typeof row.qualifying_arrival_at === "string"
        ? {
            actionId: row.qualifying_arrival_action_id,
            stopPosition: row.qualifying_arrival_stop_position,
            arrivedAt: row.qualifying_arrival_at,
          }
        : null,
    completedAt: String(row.completed_at),
  };
}

export function memberFromRow(row: Row): CrewMemberDTO {
  const usualDrink = cleanPlanUsualDrink(row.usual_drink);
  return {
    id: String(row.id),
    name: String(row.name),
    status: row.status as CrewPresenceStatus,
    joinedAt: String(row.joined_at),
    updatedAt: String(row.updated_at),
    ...(usualDrink ? { usualDrink } : {}),
  };
}
