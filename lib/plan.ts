import type { CrewMemberDTO } from "@/lib/crew";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { cleanText } from "@/lib/textClean";
import { cleanNightContext, type NightContext } from "@/lib/nightPlanning";
import { isPlanStopCount, MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { cleanSelectedDrinkPriceEvidence, type SelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";
import type { PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import type { DrinkCategory } from "@/lib/drinks";

export { DEFAULT_PLAN_COMPOSER_TITLE } from "@/lib/planTitles";
export const PLAN_TITLE_MAX = 80;
export const PLAN_STOP_MAX = MAX_PLAN_STOP_COUNT;
const PLAN_VENUE_ID_MAX = 80;
const PLAN_VENUE_NAME_MAX = 120;

/** The two grounded generation outcomes a Plan can be anchored on (§3.3). */
export const PLAN_OUTCOMES = ["route", "anchor-only"] as const;
type PlanOutcome = (typeof PLAN_OUTCOMES)[number];

/** Acceptance sources that can anchor a Plan (the four browse-to-accept surfaces). */
export const PLAN_ANCHOR_SOURCES = ["near", "map-search", "tonight", "pal"] as const;
type PlanAnchorSource = (typeof PLAN_ANCHOR_SOURCES)[number];

export type PlanAnchorMetadata = {
  venueId: string;
  source: PlanAnchorSource;
  outcome: PlanOutcome;
};

export type PlanDTO = {
  id: string;
  title: string;
  startTime: string;
  note?: string | null;
  drinkCategory?: DrinkCategory | null;
  createdAt: string;
  /** Incremented only when the canonical ordered Crawl Route is replaced. Legacy records read as revision 1. */
  routeRevision?: number | string;
  /** Defaults to draft for legacy Plan records created before Planned Night lifecycle metadata. */
  status?: PlannedNightStatus;
  /** Accepted anchor Venue kept as Stop 1. Null for legacy/manual Plans. */
  anchorVenueId?: string | null;
  /** The acceptance source that anchored the Plan. Null for legacy/manual Plans. */
  anchorSource?: PlanAnchorSource | null;
  /** Grounded generation outcome; null for legacy/manual Plans. */
  outcome?: PlanOutcome | null;
  /** Set once, immutably, on the first grounded route transition. Null while an anchor-only draft. */
  routeReadyAt?: string | null;
};

/**
 * Server-derived route readiness. A Plan is route-ready only as a grounded
 * route of a listed stop count whose immutable routeReadyAt has been stamped.
 * An anchor-only draft is never route-ready, and the OUTCOME is what says so:
 * one Stop is an ordinary deliberate size, so the count cannot decide this.
 */
export function planRouteReady(plan: PlanDTO, stopCount: number): boolean {
  return plan.outcome === "route" && typeof plan.routeReadyAt === "string" && Boolean(plan.routeReadyAt) && isPlanStopCount(stopCount);
}

/**
 * Does this Plan actually hold a Route? A grounded anchor-only draft holds one
 * accepted pub it could not build around; every other Plan carrying a valid
 * Plan stop count holds a Route, one deliberate Stop included. This is
 * the honest question a lifecycle transition and a privacy preview ask —
 * `planRouteReady` is the narrower question of whether the grounded lane
 * stamped its immutable `routeReadyAt`.
 */
export function planHasRoute(plan: PlanDTO, stopCount: number): boolean {
  if (plan.outcome === "anchor-only") return false;
  return isPlanStopCount(stopCount);
}

/** Validate optional anchor metadata supplied on Plan creation. */
export function cleanPlanAnchor(value: unknown): PlanAnchorMetadata | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const venueId = cleanText(row.venueId, PLAN_VENUE_ID_MAX);
  const source = (PLAN_ANCHOR_SOURCES as readonly unknown[]).includes(row.source) ? row.source as PlanAnchorSource : null;
  const outcome = (PLAN_OUTCOMES as readonly unknown[]).includes(row.outcome) ? row.outcome as PlanOutcome : null;
  if (!venueId || !source || !outcome) return null;
  return { venueId, source, outcome };
}

export const PLANNED_NIGHT_STATUSES = ["draft", "ready", "active", "ending", "completed", "abandoned"] as const;
export type PlannedNightStatus = (typeof PLANNED_NIGHT_STATUSES)[number];
export const CRAWL_ENDINGS = ["food", "get_home", "keep_going"] as const;
export type CrawlEnding = (typeof CRAWL_ENDINGS)[number];
export const PLAN_ACTION_TYPES = ["arrived", "skipped", "swapped", "ending"] as const;
type PlanActionType = (typeof PLAN_ACTION_TYPES)[number];
export type PlanMemberRole = "host" | "guest";
export type PlanActionDTO = { id: string; type: PlanActionType; stopPosition: number | null; ending: CrawlEnding | null; createdAt: string; routeRevision?: number; venueId?: string };

type EndingEvidenceSnapshot = {
  label: string;
  confidence: "high" | "medium" | "low" | "unknown";
  source?: string;
  observedAt?: string;
  warnings?: string[];
};

/**
 * The exact option a host confirmed at the end of a Plan. `terminalVenueId`
 * remains the final canonical pub for compatibility; this additive snapshot
 * preserves the selected food, transport, or extension instead of replacing
 * it with that pub id.
 */
type EndingSelectionBase = {
  optionId: string;
  evidenceSnapshot: EndingEvidenceSnapshot;
};

export type EndingSelection =
  | (EndingSelectionBase & { kind: "food"; externalPlaceId: string })
  | (EndingSelectionBase & { kind: "get_home" })
  | (EndingSelectionBase & { kind: "keep_going"; venueId: string });

const PLAN_TRANSITIONS: Record<PlannedNightStatus, readonly PlannedNightStatus[]> = {
  draft: ["ready", "abandoned"], ready: ["draft", "active", "abandoned"], active: ["ending", "completed", "abandoned"],
  ending: ["active", "completed", "abandoned"], completed: [], abandoned: [],
};

export function canTransitionPlannedNight(from: PlannedNightStatus, to: PlannedNightStatus): boolean {
  return from === to || PLAN_TRANSITIONS[from].includes(to);
}

export type PlanStopDTO = {
  venueId: string;
  venueName: string;
  position: number;
  selectedDrinkPriceEvidence?: SelectedDrinkPriceEvidence;
  /** Read-only: the index's listed pint, added to a member's read. Never stored. */
  listedPint?: PlanStopListedPint;
};

/** The first seat is fixed at creation. A guest never inherits a revoked seat. */
export function planHost(state: PlanState) {
  return state.hostAbsent ? undefined : state.crew[0];
}

export type PlanState = {
  hostAbsent?: true;
  plan: PlanDTO;
  stops: PlanStopDTO[];
  crew: CrewMemberDTO[];
  context?: NightContext | null;
  actions?: PlanActionDTO[];
  ending?: CrawlEnding | null;
};

/** A share-safe completed Planned Night record. Member identifiers stay server-only. */
type PlanQualifyingArrivalDTO = {
  actionId: string;
  stopPosition: number;
  arrivedAt: string;
};

export type PlanCompletionDTO = {
  id: string;
  planId: string;
  ending: CrawlEnding;
  terminalVenueId: string | null;
  endingSelection?: EndingSelection | null;
  finalPintDropId: string | null;
  routeRevision: number;
  routeSnapshot: PlanStopDTO[];
  /** Null only for legacy completion rows created before the v1 arrival gate. */
  qualifyingArrival: PlanQualifyingArrivalDTO | null;
  completedAt: string;
};

const ENDING_CONFIDENCE = ["high", "medium", "low", "unknown"] as const;

export function cleanEndingSelection(value: unknown, ending?: CrawlEnding): EndingSelection | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const kind = (CRAWL_ENDINGS as readonly unknown[]).includes(row.kind)
    ? row.kind as CrawlEnding
    : null;
  if (!kind || (ending && kind !== ending)) return null;
  const optionId = cleanText(row.optionId, 120);
  const venueId = cleanText(row.venueId, PLAN_VENUE_ID_MAX);
  const externalPlaceId = cleanText(row.externalPlaceId, 120);
  const evidence = row.evidenceSnapshot && typeof row.evidenceSnapshot === "object" && !Array.isArray(row.evidenceSnapshot)
    ? row.evidenceSnapshot as Record<string, unknown>
    : null;
  const label = cleanText(evidence?.label, 160);
  const confidence = ENDING_CONFIDENCE.includes(evidence?.confidence as (typeof ENDING_CONFIDENCE)[number])
    ? evidence?.confidence as EndingEvidenceSnapshot["confidence"]
    : null;
  if (!optionId || !label || !confidence) return null;
  const source = cleanText(evidence?.source, 240);
  const observedAt = typeof evidence?.observedAt === "string" && Number.isFinite(Date.parse(evidence.observedAt))
    ? new Date(evidence.observedAt).toISOString()
    : undefined;
  const warnings = Array.isArray(evidence?.warnings)
    ? evidence.warnings.map((warning) => cleanText(warning, 200)).filter(Boolean).slice(0, 6)
    : [];
  const evidenceSnapshot: EndingEvidenceSnapshot = {
      label,
      confidence,
      ...(source ? { source } : {}),
      ...(observedAt ? { observedAt } : {}),
      ...(warnings.length ? { warnings } : {}),
  };
  if (kind === "food") return externalPlaceId ? { kind, optionId, externalPlaceId, evidenceSnapshot } : null;
  if (kind === "keep_going") return venueId ? { kind, optionId, venueId, evidenceSnapshot } : null;
  return { kind, optionId, evidenceSnapshot };
}

export type CreatePlanInput = {
  title?: unknown;
  startTime?: unknown;
  creatorName?: unknown;
  stops?: unknown;
  context?: unknown;
};

export type CleanPlanInput = {
  title: string;
  startTime: string;
  creatorName: string;
  stops: Array<{ venueId: string; venueName: string; selectedDrinkPriceEvidence?: SelectedDrinkPriceEvidence }>;
  context: NightContext | null;
};

export { isPlanId } from "@/lib/planId";

export function cleanCreatePlan(input: CreatePlanInput): CleanPlanInput | null {
  const creatorName = cleanText(input.creatorName, 40);
  if (!creatorName || typeof input.startTime !== "string" || !Array.isArray(input.stops)) return null;
  const startMs = Date.parse(input.startTime);
  if (!Number.isFinite(startMs)) return null;
  if (input.stops.length < 1 || input.stops.length > PLAN_STOP_MAX) return null;
  const stops = input.stops.map((raw) => {
    const row = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const selectedDrinkPriceEvidence = cleanSelectedDrinkPriceEvidence(row.selectedDrinkPriceEvidence);
    return {
      venueId: cleanText(row.venueId, PLAN_VENUE_ID_MAX),
      venueName: cleanText(row.venueName, PLAN_VENUE_NAME_MAX),
      ...(selectedDrinkPriceEvidence ? { selectedDrinkPriceEvidence } : {}),
    };
  });
  if (stops.some((stop) => !stop.venueId || !stop.venueName)) return null;
  if (new Set(stops.map((stop) => canonicalBundledVenueId(stop.venueId))).size !== stops.length) return null;
  const context = input.context === undefined ? null : cleanNightContext(input.context);
  if (input.context !== undefined && !context) return null;
  return {
    title: cleanText(input.title, PLAN_TITLE_MAX) || "Tonight's Plan",
    startTime: new Date(startMs).toISOString(),
    creatorName,
    stops,
    context,
  };
}

/** The device queue has no expiry. A night that waits longer than this for signal is not credible. */
const PLAN_TAP_MAX_WAIT_MS = 48 * 60 * 60 * 1000;

/**
 * The time to record for a check-in or skip. The latest action says where the group is (lib/planBeacon.ts and
 * plan_table_beacon), and the group is at the furthest pub (lib/nightProgress.ts). So the time stays after every action
 * at this stop or an earlier one, and before every one at a later stop, whatever order they arrive in. Within that it is
 * when the person tapped. The device sends how long the tap waited, so a wrong device clock does not move it. With no
 * credible wait it is now. No two actions share a time.
 */
export function planActionTapTime(
  now: number,
  tapAgeMs: unknown,
  stopPosition: number | null | undefined,
  state: { plan: { createdAt: string }; actions?: ReadonlyArray<{ type: string; createdAt: string; stopPosition: number | null }> },
): string {
  const credible = typeof tapAgeMs === "number" && Number.isSafeInteger(tapAgeMs) && tapAgeMs >= 0 && tapAgeMs <= PLAN_TAP_MAX_WAIT_MS
    && now - tapAgeMs > Date.parse(state.plan.createdAt);
  const actions = (state.actions ?? []).map((action) => ({ ...action, at: Date.parse(action.createdAt) }));
  const taken = new Set(actions.map((action) => action.at));
  const position = stopPosition ?? 0;
  const before = Math.min(...actions.filter((action) => (action.type === "arrived" || action.type === "skipped")
    && (action.stopPosition ?? 0) > position).map((action) => action.at));
  const after = actions.filter((action) => (action.stopPosition ?? 0) <= position).map((action) => action.at + 1);
  let at = Math.min(Math.max(credible ? now - tapAgeMs : now, ...after), now);
  while (at < before && taken.has(at)) at += 1;
  if (at >= before) {
    at = before - 1;
    while (taken.has(at)) at -= 1;
  }
  return new Date(at).toISOString();
}
