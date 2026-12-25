"use client";

import { requestCurrentPosition } from "@/lib/mapLocationExposure";
import "./planAreaSelect.css";
import { PlanMapRecoveryLink } from "@/components/plan/PlanMapRecoveryLink";
import PlanComposerErrorNotice from "@/components/plan/PlanComposerErrorNotice";
import PlanGenerationAreaPicker from "@/components/plan/PlanGenerationAreaPicker";
import { isProoflessReleasedRoute, recoverPlanDrafts, resolveRequestedPlanIntent } from "@/lib/planDraftArbitration";
import { deferOnboardingSwitch, hasOnboardingAlternative, readOnboardingAlternative, recoverOnboardingSwitch, switchOnboardingPlan } from "@/lib/planOnboardingRecoveryStorage";
import {
  FormEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { readPlanOwnerHold, readServerPlanOwnerHold, subscribePlanOwnerHold } from "@/lib/planOwnerHold";
import { explicitPlanCity, matchingPlanArea, planBuilderCity, planCityHasAreas, planIntentForCity, planRecoveryConflicts, planComposerVenueIndexPath, venueNightArea, planIntakePatchCity } from "@/lib/planDestinationCity";
import PlanRequestQuestion, { PlanInterruptedSwitch, PlanSwitchOffer } from "@/components/plan/PlanRequestQuestion";
import { changedAnswers, editsTheArea, generatedRouteFeedback, NO_NIGHT_EDITS, noteNightEdit, type RouteNightLink } from "@/components/plan/generatedRouteFeedback";
import { planRouteHasDetails } from "@/components/plan/planRouteHasDetails";
import { usePlanDestinationPrefill } from "@/components/plan/usePlanDestinationPrefill";
import { ResumePlanAction, usePlanActionSignIn } from "@/components/plan/PlanActionSignIn";
import { bindPlanActionToSavedPlan } from "@/lib/planSignIn";
import { planHandleClaimBeforeSave } from "@/lib/planAccountGate";
import { deviceAccountOwner, noteTypedPlan, readTabOwnedAskPlanDraft } from "@/lib/deviceAccountIdentity";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { AcceptedContextPanel, acceptedPlanAreaLabel } from "@/components/plan/PlanAcceptedContext";
import { planStopPrice } from "@/components/plan/planStopPrice";
import { totalPlanPricePence } from "@/lib/planPerHead";
import { planWindowContainsStart } from "@/lib/planWindowContainsStart";
import PlanDescribeFirst, { type PlanEntryStarter } from "@/components/plan/PlanDescribeFirst";
import PlanDraftBack from "@/components/plan/PlanDraftBack";
import GuestPlanCleared from "@/components/plan/GuestPlanCleared";
import { usePlanRecords, useShownPlan, useTabPlanAccount } from "@/components/plan/useTabPlan";
import PlanNotReady from "@/components/plan/PlanNotReady";
import PlanOwnerHoldChoice from "@/components/plan/PlanOwnerHoldChoice";
import PlanManualStops from "@/components/plan/PlanManualStops";
import { PLAN_EARLY_SUGGEST_ID, takePlanEarlyChoice } from "@/components/plan/planEarlyChoice";
import { PlanPaintedHold } from "@/components/plan/PlanPubReturn";
import { Button } from "@/components/ui/button";
import PlanEventChoice, { eventStopBlock } from "@/components/plan/PlanEventChoice";
import PlanCreateSheet, { PlanMoreDoor } from "@/components/plan/PlanCreateSheet";
import PlanManualArrivalNotice from "@/components/plan/PlanManualArrivalNotice";
import PlanWhen from "@/components/plan/PlanWhen";
import { serverPlanCreationAttribution, trackPlanLockEvents } from "@/components/plan/planLockEvents";
import PlanNightForm, { PlanNightDescription } from "@/components/plan/PlanNightForm";
import { planNightPlace } from "@/components/plan/planNightPlace";
import { EMPTY_PLAN_NIGHT, planNightIntake, planNightTitle, type PlanNightAnswers } from "@/lib/planNight";
import PourLine from "@/components/plan/PourLine";
import { composerEntryMode, composerRouteStaleForSave, isUneditedRoute, recoveredComposerRequest } from "@/components/plan/composerDraftSaveFields";
import { stopZoneEstimate, usePlanPriceAbsence } from "@/components/plan/usePlanPriceAbsence";
import dynamic from "next/dynamic";
import { SlidersHorizontal } from "lucide-react";
import { buildCrawlMapHref } from "@/lib/crawlUrl";
import { readProviderAccountSignal, readProviderAnsweredAccountSignal } from "@/lib/authProviderRevision";
import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";
import { haptic } from "@/lib/nativeHaptics";
import { formatPence } from "@/lib/formatGbp";
import { PLAN_FIELD_LABEL, PLAN_RESUBMIT_LABEL } from "@/lib/planCopy";
import { planTimeWindowsOff, type PlanAreaTimeFits } from "@/lib/planAreaHours";
import type { PlanAreaPricedCounts } from "@/lib/planAreaPubs";
import { moveItem } from "@/lib/planStopReorder";
import { nearestNeighbourOrder, routeWalkMinutes } from "@/lib/planAddMorePubs";
import { heldSwapLine, isPriceLedAsk, swapDraftStop, swapPriceNote } from "@/lib/planStopSwap";
import {
  measuredLegMinutes, routeHasKnownPintServings, routeHeading, routeStartLabel, routeStopPricePence, routeSummaryLine, type MeasuredLegMinutes,
} from "@/lib/planRouteView";
import { ROUTED_WALK_TRANSPORT_BASIS } from "@/lib/routeLegs";
import type { WalkLegDistance } from "@/lib/walkRoute";
import { discardBody } from "@/lib/responseBody";
import { trackEvent, trackMeaningfulCoreAction } from "@/lib/analytics";
import { planAccountProp } from "@/lib/analyticsEvents";
import { errorShownKindFromStatus, trackErrorShown } from "@/lib/analyticsErrorShown";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import {
  palDraftAnswers,
  palDraftAttemptKept,
  palDraftAttempts,
  palDraftAttemptsStopAt,
  palDraftCheckingLine,
  palDraftRouteLines,
  palPlanDraftFor,
  handPickedAttempt,
  handPickedRouteNote,
  stopOneAnchor,
  type PalDraftAttempt,
  type PalPlanDraft,
  waitingDraftWords,
} from "@/lib/palPlanHandoff";
import { shouldAutoGeneratePalHandoffPlan } from "@/lib/planOccasion";
import { palPlanStartInput } from "@/lib/planWhen";
import { describeAskFromLocation, hasSavedRoute, holdPlanLinkCity, markPlanLink, NO_URL_PREFILL, passPlanLink, pickPlanCity, planLinkKept, planLinkOverSavedRoute, planLinkRequest, planLinkSent, planLinkWords, savedPlanOpensRequest, startPlanLink } from "@/components/plan/planLinkRequest";
import { cleanCultureOpener, type CultureOpenerDTO } from "@/lib/cultureCrawl";
import { readLastCrew, subscribeLastCrew } from "@/lib/lastCrew";
import { getNightArea, getNightAreasForCity, NIGHT_AREAS, type NightArea } from "@/lib/nightAreas";
import { nightAreaPickerSplits, nightAreaSelectorGroups } from "@/lib/nightAreaPicker";
import { focusForArea, nightAreaFocusFromQuery, nightAreaHasFocus, planAreaName } from "@/lib/nightAreaFocus";
import { nightAreaCoverageSummary } from "@/lib/nightPresentation";
export { nightAreaCoverageSummary } from "@/lib/nightPresentation";
import { nearestNightPatch } from "@/lib/nearestNightPatch";
import {
  readRememberedArea,
  resolveNightPatch,
  type NightPatch,
} from "@/lib/nightPatches";
import { cleanDryRoundPrices, dryRoundFromSearch, type DryRoundStopPrices } from "@/lib/dryRound";
import {
  offeredPlanPubs,
  planVenueOptions,
  type PlanVenueOption,
} from "@/lib/planVenueOptions";
import { cleanNightContext, cleanNightContextPatch, inferNightContext, type NightContext } from "@/lib/nightPlanning";
import { planDrinkName } from "@/lib/planStopDrinkPrice";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { zonePintIndexFromSlimPayload } from "@/lib/zonePriceEstimate";
import type { ZonePintIndex } from "@/lib/zones";
import { categoryLabel, DRINK_CATEGORIES, type DrinkCategory } from "@/lib/drinks";
import { cleanSelectedDrinkPriceEvidence, type SelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";
import {
  cleanPlanPintPrice, type PlanPintPriceFields, type PlanPintPriceOrigin, type RawPlanPintPriceFields,
} from "@/lib/planPintPrice";
import { planBudgetLedgerStops } from "@/lib/planBudgetCrawl";
export { selectedDrinkPriceDescription } from "@/lib/planSelectedDrinkPriceEvidence";
import type { CityId } from "@/lib/cities";
import {
  isPlanStopCount,
  cleanPlanStopCountSource,
  matchPlanStopCount,
  MAX_PLAN_STOP_COUNT,
  normalizePlanStopCount,
  resolvePlanStopCountIntent,
  planStopCountPhrase,
  PLAN_STOP_COUNTS,
  type PlanStopCount,
  type PlanStopCountSource,
} from "@/lib/planStopCount";
import { DEFAULT_PLAN_COMPOSER_TITLE, planHasRoute, type PlanState } from "@/lib/plan";
import { USUAL_LOT_PLAN_TITLE } from "@/lib/planTitles";
import { canonicalPlanDraftForWrite, planDraftCityId, parsePlanDraft, parsePlanDraftEnvelope, PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope, type PlanDraftWriteResult, type StoredPlanDraft } from "@/lib/planDraft";
import { consumePlanManualArrivalIntent, initialPlanManualArrivalStops, resolvePlanManualArrival } from "@/lib/planManualArrival";
import { parsePlanRouteDraftV2, reconcilePlanRouteDrafts, PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, type ParsedPlanRouteDraft } from "@/lib/planRouteDraft";
import { PLANNING_INTENT_SOURCES, parsePlanningIntent, readPlanningIntent, settlePlanningIntent, type PlanningIntentSource } from "@/lib/planningIntent";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import {
  composerCreatePayload,
  COMPOSER_OWNERSHIP_CHANGED,
  assertComposerOwnership,
  composerAcceptanceStorage,
  ownsAcceptance,
  readComposerAcceptanceRecords,
  type ComposerRequestOwner,
  clearPersistedPlanDrafts,
  composerLockErrorFromResponse,
  lockRefusal,
  ROUTE_NEEDS_REFRESH_STATUS,
  releaseAcceptedPlanContext, releasedAcceptanceStatus, replaceConflictingComposerRecords,
  resolveComposerHydration,
  seedProvisionalStop1,
  UNRESOLVED_ACCEPTED_STOP_LABEL,
  UNRESOLVED_ACCEPTED_VENUE_NAME,
  type ComposerHydration,
} from "@/lib/planComposerHandoff";
import {
  composerGeolocationMaySeedIntake,
  mergeSubmittedNightContext,
  mergePlanTemplateFields,
  nightAreaFromPlanQuery,
  syncPlanIntakeAreaFromQuery,
} from "@/lib/planComposerChipFill";
import { writePlanCapability, fetchPlanSeat } from "@/lib/planSessionCapability";
import { planReportLine, rememberPlanReportLine } from "@/lib/planReportLine";
import { markPalRouteActivation } from "@/lib/pubPal";
import { recordWebPushHighIntentAction } from "@/lib/webPushPrompt";
import { clearPersistentPlanMutationKey, preparePlanMutationKey, rememberPlanMutationKey, type StoredMutationKey } from "@/lib/planMutationKey";
import { writeDeviceNightContext } from "@/lib/nightProfileClient";
import { errorMessageFrom, readApiJson } from "@/lib/apiErrorMessage";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import {
  buildPlanGenerationIntakeBody,
  clearPlanIntakeDraft,
  canSeedPlanIntakeArea,
  createPlanIntakeDraft,
  defaultLondonStartInput,
  londonDateTimeInputFromIso,
  londonDateTimeInputToIso,
  londonNightsAhead,
  nextLondonOccurrenceIso,
  nightAreaForPlanIntakePatch,
  parsePlanIntakeDraftWithMetadata,
  planIntakeHandoff,
  planIntakeNightContextPatch,
  planIntakeStepHasAnswer,
  PLAN_INTAKE_STORAGE_KEY,
  PLAN_TIME_WINDOWS,
  readPlanIntakeDraftWithMetadata,
  reopenPlanIntakeStep,
  resolveFutureLondonStartIso,
  resolvePlanIntakeAreaSeed,
  settlePlanIntakeStep,
  skipRemainingPlanIntake,
  tonightLondonStartInput,
  writePlanIntakeDraft,
  type PlanIntakeDraft,
  type PlanIntakeStep,
} from "@/lib/planIntake";

// These parts load when the composer renders them. The entry does not need
// them and must meet the JS ceiling in perf/route-budgets.json. Stop-list
// styles live in app/plan/plan.css so layout is ready before its chunk arrives.
// Tune details loads its own CSS.
const PlanIntake = dynamic(() => import("@/components/plan/PlanIntake"), { loading: () => null });
const PlanTimeSelect = dynamic(() => import("@/components/plan/PlanTimeSelect"), { loading: () => null });
const PlanTemplateRow = dynamic(() => import("@/components/plan/PlanTemplateRow"), { loading: () => null });
const PlanCultureOpener = dynamic(() => import("@/components/plan/PlanCultureOpener"), { loading: () => null });
const PlanRouteStaleNotice = dynamic(() => import("@/components/plan/PlanRouteStaleNotice"), { loading: () => null });
const PlanStopList = dynamic(() => import("@/components/plan/PlanStopList"), {
  ssr: false,
  loading: () => <div className="planStops__placeholder" aria-hidden="true" />,
});
const PlanTuneSheet = dynamic(() => import("@/components/plan/PlanTuneSheet"), { ssr: false });
const PlanBudgetLedger = dynamic(() => import("@/components/plan/PlanBudgetLedger"), { ssr: false });
const PlanDryRoundLedger = dynamic(() => import("@/components/plan/PlanDryRoundLedger"), { ssr: false });
const PlanRouteMiniMap = dynamic(() => import("@/components/plan/PlanRouteMiniMap").catch(() => () => null), { ssr: false });

type RouteRevision = string | number;
type RouteAlternative = PlanPintPriceFields & {
  venueId: string;
  venueName: string;
  selectedDrinkPriceEvidence?: SelectedDrinkPriceEvidence;
};
export type DraftStop = PlanPintPriceFields & {
  key: number;
  venueId: string;
  venueName: string;
  reason?: string;
  selectedDrinkPriceEvidence?: SelectedDrinkPriceEvidence;
  /** Set by a saved plan, which knows where the group has been. A new route looks it up. */
  closure?: string | null;
  /** The routed leg into this stop and the venue it was walked from. */
  walkingMinutesFromPrevious?: number | null;
  walkFromVenueId?: string;
  alternatives: RouteAlternative[];
};

export type ComposerRouteMutation = {
  accepted: boolean;
  stops: DraftStop[];
  groundingProof: string | null;
  createOperationKey: string | null;
  planAnchor: GeneratedPlanAnchor | null;
  routeStale: boolean;
};

export function composerRouteMutation(input: {
  currentStops: DraftStop[];
  nextStops: DraftStop[];
  heldVenueId?: string | null;
  groundingProof: string | null;
  createOperationKey: string | null;
  planAnchor: GeneratedPlanAnchor | null;
  routeStale: boolean;
  /** The same venues in a new order. See the proof rule below. */
  reorder?: boolean;
  /** One stop swapped to an alternative the generator offered for it. See the proof rule below. */
  swapToAlternative?: boolean;
}): ComposerRouteMutation {
  const heldVenueId = input.heldVenueId ?? null;
  if (heldVenueId && input.nextStops[0]?.venueId !== heldVenueId) {
    return {
      accepted: false,
      stops: input.currentStops,
      groundingProof: input.groundingProof,
      createOperationKey: input.createOperationKey,
      planAnchor: input.planAnchor,
      routeStale: input.routeStale,
    };
  }
  // A legacy (V1) grounding proof commits to the SET of venues the route may
  // use, so the same venues in a new order are still covered by it. An anchored
  // route carries a V2 proof that binds the exact order (lib/planGrounding.server.ts),
  // so for that route a reorder is an identity change like any other.
  const sameVenueSet = input.currentStops.length === input.nextStops.length
    && new Set(input.currentStops.map((stop) => stop.venueId)).size === input.currentStops.length
    && input.currentStops.every((stop) => input.nextStops.some((next) => next.venueId === stop.venueId));
  if (input.reorder && sameVenueSet && !input.planAnchor) {
    return {
      accepted: true,
      stops: input.nextStops,
      groundingProof: input.groundingProof,
      createOperationKey: input.createOperationKey,
      planAnchor: input.planAnchor,
      routeStale: input.routeStale,
    };
  }
  // The same V1 proof covers every alternative the generator attached to a stop
  // (app/api/plans/generate/route.ts grounds it over the stops plus those
  // alternatives), so swapping to one is still a route the server proved and
  // the night stays lockable without a refresh. The server re-checks the proof
  // at Lock and marks the plan ungrounded if it does not cover a stop, so this
  // can never claim a check that did not happen. An anchored V2 proof binds the
  // exact route, so for that route a swap is an identity change like any other.
  if (input.swapToAlternative && input.groundingProof && !input.planAnchor
    && input.currentStops.length === input.nextStops.length) {
    return {
      accepted: true,
      stops: input.nextStops,
      groundingProof: input.groundingProof,
      createOperationKey: input.createOperationKey,
      planAnchor: input.planAnchor,
      routeStale: input.routeStale,
    };
  }
  const identityChanged = input.currentStops.length !== input.nextStops.length
    || input.currentStops.some((stop, index) => stop.venueId !== input.nextStops[index]?.venueId);
  return {
    accepted: true,
    stops: input.nextStops,
    groundingProof: identityChanged ? null : input.groundingProof,
    createOperationKey: identityChanged ? null : input.createOperationKey,
    planAnchor: input.planAnchor,
    routeStale: identityChanged || input.routeStale,
  };
}

/** A venue that changed no longer owns the walk and the price the old one was given. */
const NO_TIMING_OR_PRICE = {
  walkingMinutesFromPrevious: undefined,
  walkFromVenueId: undefined,
  estimatedPintPricePence: undefined,
  priceKind: undefined,
  pintPriceEvidence: undefined,
} satisfies Partial<DraftStop>;

/** The stop a chosen pub makes: a venue record, with nothing of the last one left on it. */
export function pickedPlanStop(stop: DraftStop, venue: PlanVenueOption): DraftStop {
  return {
    key: stop.key,
    venueId: venue.id,
    venueName: venue.name,
    ...NO_TIMING_OR_PRICE,
    alternatives: [],
  };
}

/** The area and daypart a route was sorted for, which a later edit to the night does not move. */
type RouteNight = Pick<Partial<NightContext>, "nightArea" | "areaFocus" | "daypart">;

export type StoredRouteDraft = {
  savedAt?: string;
  stops: DraftStop[];
  nightContext: NightContext | null;
  explicitNightContext?: Partial<NightContext>;
  routeNight: RouteNight | null;
  routeRevision: RouteRevision | null;
  routeStale: boolean;
  /** The stored route was current, and only its approval ran out. */
  approvalRanOut?: boolean;
  groundingProof: string | null;
  createOperationKey: string | null;
  planAnchor: GeneratedPlanAnchor | null;
};


export type GeneratedPlanAnchor = {
  venueId: string;
  source: PlanningIntentSource;
  outcome: "route" | "anchor-only";
};

function cleanGeneratedPlanAnchor(value: unknown): GeneratedPlanAnchor | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { venueId?: unknown; source?: unknown; outcome?: unknown };
  const venueId = typeof row.venueId === "string" ? row.venueId.trim() : "";
  if (!venueId || venueId.length > 128) return null;
  if (
    typeof row.source !== "string"
    || !(PLANNING_INTENT_SOURCES as readonly string[]).includes(row.source)
  ) return null;
  if (row.outcome !== "route" && row.outcome !== "anchor-only") return null;
  return {
    venueId,
    source: row.source as PlanningIntentSource,
    outcome: row.outcome,
  };
}

/** Read only explicit server-returned anchor metadata. */
export function generatedPlanAnchorFromResponse(value: unknown): GeneratedPlanAnchor | null {
  if (!value || typeof value !== "object") return null;
  const row = value as {
    anchored?: unknown;
    anchorVenueId?: unknown;
    anchorSource?: unknown;
    outcome?: unknown;
  };
  if (row.anchored !== true) return null;
  return cleanGeneratedPlanAnchor({
    venueId: row.anchorVenueId,
    source: row.anchorSource,
    outcome: row.outcome,
  });
}

function routeCheckNotice(confidence: unknown): string {
  if (!confidence || typeof confidence !== "object" || !Array.isArray((confidence as { missingEvidence?: unknown }).missingEvidence)) {
    return "Opening and travel checks are unavailable for this draft.";
  }
  const missing = (confidence as { missingEvidence: unknown[] }).missingEvidence;
  if (missing.some((item) => typeof item !== "string")) return "Opening and travel checks are unavailable for this draft.";
  const opening = missing.includes("opening_hours") || missing.includes("current_opening_hours");
  const travel = missing.includes("transport_anchor") || missing.includes("terminal_get_home");
  return [opening ? "Opening times are not checked." : "", travel ? "Check travel before you go." : ""].filter(Boolean).join(" ");
}

/** A created Plan consumes acceptance only when the accepted Venue remains Stop 1. */
export function planCreationConsumesPlanningIntent(
  intent: { acceptedVenueId: string } | null,
  stops: ReadonlyArray<{ venueId: string }>,
): boolean {
  return Boolean(intent && stops[0]?.venueId === intent.acceptedVenueId);
}

/**
 * A created Plan leaves draft the moment it really holds a route. The
 * describe-first journey carries no anchor at all, so its Stops are the only
 * evidence there is; a one-Stop anchor-only draft stays a draft.
 */
export function createdPlanNeedsReadyTransition(state: PlanState): boolean {
  return (state.plan.status ?? "draft") === "draft" && planHasRoute(state.plan, state.stops.length);
}

/**
 * What a just-created Plan still owes its own record, or null when it owes
 * nothing. Creation can come back without the Night Context it was given (the
 * store's context-free fallback while migration 0106 is unapplied), and this
 * is the only place that ever writes one, so a Plan that came back without it
 * gets it here rather than losing it for good.
 */
export function createdPlanMetadataPatch(
  state: PlanState,
  nightContext: NightContext | null,
): { status?: "ready"; context?: NightContext } | null {
  const needsReady = createdPlanNeedsReadyTransition(state);
  const needsContext = Boolean(nightContext) && !state.context;
  if (!needsReady && !needsContext) return null;
  return {
    ...(needsReady ? { status: "ready" as const } : {}),
    ...(nightContext ? { context: nightContext } : {}),
  };
}

function settleConsumedPlanningIntent(stops: ReadonlyArray<{ venueId: string }>, owner: ComposerRequestOwner | null): void {
  if (!ownsAcceptance(owner)) return;
  const storage = composerAcceptanceStorage(safeSessionStorage(), owner, "session");
  if (planCreationConsumesPlanningIntent(readPlanningIntent({ storage, cleanupInvalid: false }), stops)) {
    settlePlanningIntent("plan-created", { storage });
  }
}

/** Trust only the generator's explicit server-owned grounding assertion. */
export function isGroundedGeneratedRoute(value: unknown, stops: readonly DraftStop[]): boolean {
  if (
    !value
    || typeof value !== "object"
    || (value as { grounded?: unknown }).grounded !== true
    || typeof (value as { groundingProof?: unknown }).groundingProof !== "string"
    || !(value as { groundingProof: string }).groundingProof
  ) return false;
  if (isPlanStopCount(stops.length)) return true;
  const anchor = generatedPlanAnchorFromResponse(value);
  return Boolean(
    anchor?.outcome === "anchor-only"
    && stops.length === 1
    && stops[0]?.venueId === anchor.venueId,
  );
}

function cleanRouteRevision(value: unknown): RouteRevision | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  return null;
}

/** Read the revision wherever the canonical PlanState places it. */
function routeRevisionFromState(value: unknown): RouteRevision | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { routeRevision?: unknown; revision?: unknown; plan?: unknown };
  const direct = cleanRouteRevision(row.routeRevision ?? row.revision);
  if (direct !== null) return direct;
  if (row.plan && typeof row.plan === "object") {
    const plan = row.plan as { routeRevision?: unknown; revision?: unknown };
    return cleanRouteRevision(plan.routeRevision ?? plan.revision);
  }
  return null;
}

function cleanRouteAlternative(value: unknown, priceOrigin: PlanPintPriceOrigin): RouteAlternative | null {
  if (!value || typeof value !== "object") return null;
  const row = value as RawPlanPintPriceFields & {
    venueId?: unknown;
    venueName?: unknown;
    name?: unknown;
    selectedDrinkPriceEvidence?: unknown;
  };
  const venueId = typeof row.venueId === "string" ? row.venueId.trim() : "";
  const venueName = typeof row.venueName === "string"
    ? row.venueName.trim()
    : typeof row.name === "string" ? row.name.trim() : "";
  if (!venueId || !venueName) return null;
  const selectedDrinkPriceEvidence = cleanSelectedDrinkPriceEvidence(row.selectedDrinkPriceEvidence);
  return {
    venueId,
    venueName,
    ...(selectedDrinkPriceEvidence ? { selectedDrinkPriceEvidence } : {}),
    ...cleanPlanPintPrice(venueId, row, priceOrigin),
  };
}

function routeAlternatives(value: unknown, priceOrigin: PlanPintPriceOrigin): RouteAlternative[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate) => {
    const cleaned = cleanRouteAlternative(candidate, priceOrigin);
    return cleaned ? [cleaned] : [];
  });
}

/**
 * What the generator timed for one stop, read defensively off the
 * wire or a stored draft. A walk is kept only when it was routed on foot: the
 * wire says so in its transport basis, and a stored draft only ever saved one
 * (with the stop it was walked from). A straight-line estimate is not a walk.
 */
function generatedStopTiming(
  row: {
    walkingMinutesFromPrevious?: unknown;
    walkFromVenueId?: unknown;
    operationalEvidence?: unknown;
  },
  previousCandidate: unknown,
  index: number,
): Pick<DraftStop, "walkingMinutesFromPrevious" | "walkFromVenueId"> {
  const previous = previousCandidate as { venueId?: unknown } | undefined;
  const stored = typeof row.walkFromVenueId === "string" && row.walkFromVenueId.trim()
    ? row.walkFromVenueId.trim() : undefined;
  const routed = Boolean(stored) || (
    Boolean(row.operationalEvidence) && typeof row.operationalEvidence === "object"
    && (row.operationalEvidence as { transportBasis?: unknown }).transportBasis === ROUTED_WALK_TRANSPORT_BASIS
  );
  const walkFromVenueId = stored
    ?? (typeof previous?.venueId === "string" && previous.venueId.trim() ? previous.venueId.trim() : undefined);
  const minutes = row.walkingMinutesFromPrevious;
  const walkMinutes = routed && typeof minutes === "number" && Number.isFinite(minutes) && minutes >= 0 && minutes <= 600
    ? Math.round(minutes) : null;
  return {
    ...(index > 0 && walkMinutes !== null && walkFromVenueId
      ? { walkingMinutesFromPrevious: walkMinutes, walkFromVenueId } : {}),
  };
}

/** Keep the generator's alternatives attached to their stop for preview swaps. */
export function routeStopsFromGenerated(value: unknown, alternativePool?: unknown): DraftStop[] {
  return routeStopsFromValue(value, "generated", alternativePool, false);
}

function routeStopsFromValue(
  value: unknown, priceOrigin: PlanPintPriceOrigin, alternativePool: unknown, unfinished: boolean,
): DraftStop[] {
  if (!Array.isArray(value)) return [];
  const candidates = value.slice(0, MAX_PLAN_STOP_COUNT);
  const currentVenueIds = new Set(candidates.flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object") return [];
    const row = candidate as { venueId?: unknown };
    return typeof row.venueId === "string" && row.venueId.trim() ? [row.venueId.trim()] : [];
  }));
  const pool = routeAlternatives(alternativePool, priceOrigin).filter((alternative, index, all) => (
    !currentVenueIds.has(alternative.venueId)
    && all.findIndex((candidate) => candidate.venueId === alternative.venueId) === index
  ));
  return candidates.flatMap((candidate, index) => {
    if (!candidate || typeof candidate !== "object") return [];
    const row = candidate as RawPlanPintPriceFields & {
      venueId?: unknown;
      venueName?: unknown;
      name?: unknown;
      reason?: unknown;
      selectedDrinkPriceEvidence?: unknown;
      walkingMinutesFromPrevious?: unknown;
      walkFromVenueId?: unknown;
      operationalEvidence?: unknown;
      alternatives?: unknown;
      options?: unknown;
    };
    const venueId = typeof row.venueId === "string" ? row.venueId.trim() : "";
    const venueName = typeof row.venueName === "string"
      ? row.venueName.trim()
      : typeof row.name === "string" ? row.name.trim() : "";
    if (!venueId || !venueName) return unfinished && row.venueId === "" && row.venueName === ""
      ? [{ key: index + 1, venueId: "", venueName: "", alternatives: [] }] : [];
    const nested = routeAlternatives(row.alternatives ?? row.options, priceOrigin);
    const alternatives = [...nested, ...pool].filter((alternative, alternativeIndex, all) => (
      !currentVenueIds.has(alternative.venueId)
      && all.findIndex((candidate) => candidate.venueId === alternative.venueId) === alternativeIndex
    ));
    const selectedDrinkPriceEvidence = cleanSelectedDrinkPriceEvidence(row.selectedDrinkPriceEvidence);
    const timing = generatedStopTiming(row, candidates[index - 1], index);
    return [{
      key: index + 1,
      venueId,
      venueName,
      ...(typeof row.reason === "string" && row.reason.trim() ? { reason: row.reason.trim() } : {}),
      ...(selectedDrinkPriceEvidence ? { selectedDrinkPriceEvidence } : {}),
      ...timing,
      ...cleanPlanPintPrice(venueId, row, priceOrigin),
      alternatives,
    }];
  });
}

function sameList(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function nightContextChanged(before: NightContext | null, after: NightContext | null): boolean {
  if (!before || !after) return before !== after;
  return before.nightArea !== after.nightArea
    || before.daypart !== after.daypart
    || before.partyType !== after.partyType
    || before.groupSize !== after.groupSize
    || before.budget !== after.budget
    || before.budgetLimitPence !== after.budgetLimitPence
    || before.zeroProof !== after.zeroProof
    || before.drinkCategory !== after.drinkCategory
    || before.drinkServing !== after.drinkServing
    || before.wetherspoonsPreferred !== after.wetherspoonsPreferred
    || normalizePlanStopCount(before.stopCount) !== normalizePlanStopCount(after.stopCount)
    || !sameList(before.atmosphere, after.atmosphere)
    || !sameList(before.foodNeeds, after.foodNeeds)
    || !sameList(before.accessibility, after.accessibility)
    || !sameList(before.transportConstraints, after.transportConstraints);
}

export function applyPlanStopCount(
  draft: PlanIntakeDraft,
  context: NightContext | null,
  stopCount: PlanStopCount | undefined,
  stopCountSource?: PlanStopCountSource,
): { draft: PlanIntakeDraft; context: NightContext | null } {
  stopCountSource = cleanPlanStopCountSource(stopCountSource, stopCount);
  return {
    draft: draft.answers.stopCount === stopCount && draft.answers.stopCountSource === stopCountSource
      ? draft
      : { ...draft, answers: { ...draft.answers, stopCount, stopCountSource } },
    context: !context || stopCount === undefined || context.stopCount === stopCount
      ? context
      : { ...context, stopCount },
  };
}

function routeNightOf(context: Partial<NightContext> | null): RouteNight | null {
  if (!context?.nightArea && !context?.daypart) return null;
  return {
    ...(context.nightArea ? { nightArea: context.nightArea } : {}),
    ...(context.areaFocus ? { areaFocus: context.areaFocus } : {}),
    ...(context.daypart ? { daypart: context.daypart } : {}),
  };
}

export function parsePlanRouteDraft(raw: string | null): StoredRouteDraft | null {
  if (!raw || raw.length > 30_000) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredRouteDraft>;
    const stops = routeStopsFromValue(value.stops, "stored", undefined, true);
    if (!stops.length) return null;
    const nightContext = cleanNightContext(value.nightContext) ?? null;
    const explicitNightContext = cleanNightContextPatch(value.explicitNightContext);
    const routeStale = value.routeStale === true;
    const savedAtTime = typeof value.savedAt === "string" ? Date.parse(value.savedAt) : NaN;
    const savedAt = Number.isFinite(savedAtTime)
      && new Date(savedAtTime).toISOString() === value.savedAt
      && savedAtTime <= Date.now() + 5 * 60 * 1000
      ? value.savedAt : undefined;
    return {
      ...(savedAt ? { savedAt } : {}),
      stops,
      nightContext,
      ...(explicitNightContext && Object.keys(explicitNightContext).length ? { explicitNightContext } : {}),
      routeNight: value.routeNight === undefined && !routeStale
        ? routeNightOf(nightContext)
        : routeNightOf(cleanNightContextPatch(value.routeNight)),
      routeRevision: cleanRouteRevision(value.routeRevision),
      routeStale,
      groundingProof: typeof value.groundingProof === "string" && value.groundingProof.length <= 8_000
        ? value.groundingProof
        : null,
      createOperationKey: typeof value.createOperationKey === "string" && value.createOperationKey.length <= 120
        ? value.createOperationKey
        : null,
      planAnchor: cleanGeneratedPlanAnchor(value.planAnchor),
    };
  } catch {
    return null;
  }
}

type ComposerDraftPair = { v1: string | null; v2: string | null };
type ComposerGeneratedRelease = {
  operationKey: string;
  provisionalSavedAt: string;
};

function readComposerDraftBytes(storage: Storage | null, v1Key: string, v2Key: string) {
  let v1: string | null | undefined;
  let v2: string | null | undefined;
  try { v1 = storage?.getItem(v1Key); } catch {}
  try { v2 = storage?.getItem(v2Key); } catch {}
  const pair = v1 !== undefined && v2 !== undefined ? { v1, v2 } : null;
  return { v1: v1 ?? null, v2: v2 ?? null, pair };
}

function readComposerSessionDraft() {
  const session = readComposerDraftBytes(safeSessionStorage(), PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY);
  const now = Date.now();
  return {
    plan: session.pair ? parsePlanDraftEnvelope(session.v2, session.v1, now) : null,
    legacyDraft: parsePlanDraft(session.v1, now),
    legacyDraftMissing: session.pair?.v1 === null,
  };
}

/** Drops the approval of a route. The night's name and the mark of a pub picked in its area (`reason`) approve nothing. */
function composerRoutePreview(
  { stops, savedAt, explicitNightContext, routeNight }: Pick<StoredRouteDraft, "savedAt" | "explicitNightContext" | "routeNight"> & { stops: Pick<DraftStop, "key" | "venueId" | "venueName" | "reason">[] },
  nightContext: NightContext | null = null,
): StoredRouteDraft {
  return {
    savedAt, explicitNightContext, nightContext, routeNight,
    stops: stops.map(({ key, venueId, venueName, reason }) => ({ key, venueId, venueName, ...(reason ? { reason } : {}), alternatives: [] })),
    routeRevision: null,
    routeStale: true,
    groundingProof: null,
    createOperationKey: null,
    planAnchor: null,
  };
}

function composerRouteValidationFailed(
  route: StoredRouteDraft | null,
  value: ParsedPlanRouteDraft["value"],
): boolean {
  return value.routeStale && (!route?.routeStale || Boolean(route.groundingProof && !value.groundingProof));
}

function recoverLegacyComposerRoute(
  route: StoredRouteDraft,
  value: ParsedPlanRouteDraft["value"] | undefined,
  planAnchor: GeneratedPlanAnchor | null,
): StoredRouteDraft {
  // Raw V1 supplies rollback stops. The route reader supplies approval.
  if (!value || composerRouteValidationFailed(route, value)) {
    return { ...composerRoutePreview(route), approvalRanOut: !route.routeStale };
  }
  return {
    ...route,
    routeStale: value.routeStale,
    groundingProof: value.groundingProof,
    createOperationKey: value.operationKey,
    planAnchor,
  };
}

function readComposerRouteDraft(bytes = readComposerDraftBytes(safeLocalStorage(), PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY)): {
  route: StoredRouteDraft | null;
  envelope: ParsedPlanRouteDraft | null;
  conflicting: boolean;
  ambiguous: boolean;
  otherSavedAt: string | null;
  pair: ComposerDraftPair | null;
} {
  const { v1, v2, pair } = bytes;
  const route = parsePlanRouteDraft(v1);
  const { envelope, conflicting, ambiguous } = reconcilePlanRouteDrafts(v2, v1);
  const otherSavedAt = ambiguous ? parsePlanRouteDraftV2(v2)?.savedAt ?? null : null;
  const value = envelope?.value;
  const planAnchor: GeneratedPlanAnchor | null = value?.anchorVenueId && value.anchorSource && value.outcome !== "unanchored"
    ? { venueId: value.anchorVenueId, source: value.anchorSource, outcome: value.outcome }
    : null;
  if (value?.stops.some((stop) => !stop.venueId || !stop.venueName)) return {
    conflicting,
    ambiguous,
    otherSavedAt,
    pair,
    envelope,
    route: {
      savedAt: envelope?.savedAt ?? undefined,
      stops: value.stops,
      nightContext: null,
      routeNight: null,
      routeRevision: null,
      routeStale: true,
      groundingProof: null,
      createOperationKey: null,
      planAnchor: null,
    },
  };
  if (!envelope || envelope.legacy) return {
    conflicting,
    ambiguous,
    otherSavedAt,
    pair,
    route: route && recoverLegacyComposerRoute(route, value, planAnchor),
    envelope,
  };
  const canonical = parsePlanRouteDraft(JSON.stringify({
    ...envelope.value,
    savedAt: envelope.savedAt,
    createOperationKey: envelope.value.operationKey,
    planAnchor,
  }));
  const recovered = canonical && (!conflicting && route
    ? { ...canonical, stops: route.stops, routeNight: route.routeNight, explicitNightContext: route.explicitNightContext }
    : canonical);
  const newest = parsePlanRouteDraft(v2);
  return {
    conflicting,
    ambiguous,
    otherSavedAt,
    pair,
    route: recovered && (ambiguous || composerRouteValidationFailed(newest, envelope.value)
      ? { ...composerRoutePreview(ambiguous ? { ...recovered, routeNight: null } : recovered), approvalRanOut: newest?.routeStale === false }
      : recovered),
    envelope,
  };
}

function composerRouteForHandoff(envelope: ParsedPlanRouteDraft | null) {
  // Keep the stale record available for ordering without recovering its anchor.
  return envelope?.value.routeStale ? null : envelope;
}

function recoveredComposerAnchor(
  records: Omit<Parameters<typeof recoverPlanDrafts>[0], "route">,
  envelope: ParsedPlanRouteDraft | null,
  resolved: ReturnType<typeof recoverPlanDrafts>,
  acceptedAnchor: ComposerHydration["acceptedAnchor"],
): ComposerHydration["acceptedAnchor"] {
  const acceptedIntent = records.planningIntent
    && Date.parse(records.planningIntent.acceptedAt) < Date.parse(envelope?.savedAt ?? "")
    ? records.planningIntent : null;
  const provisionalAnchor = records.plan?.draft.acceptedAnchor ?? (acceptedIntent ? {
    venueId: acceptedIntent.acceptedVenueId,
    source: acceptedIntent.source,
    cityId: acceptedIntent.cityId,
    acceptedArea: acceptedIntent.acceptedArea,
    startsAt: acceptedIntent.startsAt,
    expiresAt: acceptedIntent.expiresAt,
  } : null);
  return (resolved.datedProvisionalSuccessor || resolved.routeWins) && !resolved.acceptanceUnavailable && provisionalAnchor && acceptedAnchor
    && provisionalAnchor.venueId === acceptedAnchor.venueId
    && provisionalAnchor.source === acceptedAnchor.source
    ? provisionalAnchor : acceptedAnchor;
}

// A hand-edited crawl has no proof to tie its route to the request, so a later
// request save wins. The same pubs still belong to the night that was asked for.
function recoveredHandEditedContext(
  entryMode: string | undefined,
  route: ReturnType<typeof readComposerRouteDraft>["route"],
  previewStops: StoredPlanDraft["stops"] | undefined,
) {
  const handEdited = entryMode === "manual" ? route : null;
  return handEdited && !handEdited.groundingProof && !handEdited.createOperationKey
    && composerStopIdentity(handEdited.stops) === composerStopIdentity(previewStops ?? []) ? handEdited.nightContext : null;
}

function projectComposerRecovery(
  records: Omit<Parameters<typeof recoverPlanDrafts>[0], "route">,
  routeRecovery: ReturnType<typeof readComposerRouteDraft>,
) {
  const resolved = recoverPlanDrafts({
    ...records,
    route: routeRecovery.envelope ? {
      ...routeRecovery.envelope,
      conflicting: routeRecovery.conflicting,
      ambiguous: routeRecovery.ambiguous,
      otherSavedAt: routeRecovery.otherSavedAt,
      explicitNightContext: routeRecovery.route?.explicitNightContext,
    } : null,
  });
  const previewStops = resolved.sessionWins && resolved.planDraft
    ? resolved.planDraft.draft.stops : routeRecovery.route?.stops;
  const sessionCandidatesChanged = resolved.sessionWins
    && JSON.stringify(resolved.planDraft?.draft.stops) !== JSON.stringify(routeRecovery.route?.stops
      .map(({ key, venueId, venueName }) => ({ key, venueId, venueName })));
  const useSessionCandidateDate = sessionCandidatesChanged || (resolved.sessionWins && routeRecovery.ambiguous);
  const needsPreview = (resolved.sessionWins || resolved.acceptanceUnavailable) && routeRecovery.route;
  const undisputed = routeRecovery.ambiguous || routeRecovery.conflicting ? null : routeRecovery.route;
  // The same pubs went stale: a later time or an old approval. A current route that loses is another request's.
  const sameNight = undisputed?.routeStale && composerStopIdentity(undisputed.stops) === composerStopIdentity(previewStops ?? []) ? undisputed : null;
  const handEditedContext = recoveredHandEditedContext(resolved.recoveredDraft?.entryMode, routeRecovery.route, previewStops);
  const route = resolved.requestOnly ? { ...routeRecovery, route: null, envelope: null }
    : needsPreview && previewStops?.length ? {
      ...routeRecovery,
      envelope: null,
      route: {
        ...composerRoutePreview({
          stops: sameNight?.stops ?? previewStops, routeNight: sameNight?.routeNight ?? null,
          savedAt: useSessionCandidateDate ? resolved.planDraft?.savedAt ?? undefined : routeRecovery.route?.savedAt,
          explicitNightContext: resolved.intent.explicitNightContext,
        }, handEditedContext),
        planAnchor: handEditedContext ? undisputed?.planAnchor ?? null : null,
      },
    } : routeRecovery;
  let handoff: ComposerHydration | null = null;
  try {
    const candidate = resolveComposerHydration({
      planDraft: resolved.acceptanceUnavailable ? null : resolved.planDraft,
      routeDraft: composerRouteForHandoff(route.envelope),
      intakeDraft: resolved.intakeDraft,
      planningIntent: resolved.planningIntent,
      rememberedArea: resolved.routeWins ? null : readRememberedArea(),
    });
    candidate.acceptedAnchor = recoveredComposerAnchor(records, routeRecovery.envelope, resolved, candidate.acceptedAnchor);
    handoff = candidate.active ? candidate : null;
  } catch {}
  const provisionalRequest = resolved.provisionalRequest || Boolean(seedProvisionalStop1({
    acceptedVenueId: handoff?.heldVenueId,
    recoveredRouteStops: route.route?.stops,
    recoveredPlanStops: resolved.recoveredDraft?.stops,
  }));
  return { ...resolved, provisionalRequest, route, handoff };
}

type ComposerPreviewCopy = {
  route: StoredRouteDraft;
  corroboratedSessionDate: string | null;
  originalPair: ComposerDraftPair;
};

function sameComposerDraftPair(left: ComposerDraftPair | null, right: ComposerDraftPair | null): boolean {
  return Boolean(left && right && left.v1 === right.v1 && left.v2 === right.v2);
}

function canCopyRecoveredRoute(
  corroboratedSessionDate: string | null,
  stored: ReturnType<typeof readComposerRouteDraft>,
  originalPair?: ComposerDraftPair,
): boolean {
  if (!stored.pair || !stored.envelope || !stored.route) return false;
  if (originalPair && !sameComposerDraftPair(originalPair, stored.pair)) return false;
  if (!stored.ambiguous) return true;
  const sessionTime = Date.parse(corroboratedSessionDate ?? "");
  return sessionTime > Date.parse(stored.route.savedAt ?? "")
    && sessionTime > Date.parse(stored.otherSavedAt ?? "");
}

function recoveredPreviewForStorage(
  recovery: ReturnType<typeof projectComposerRecovery>,
  stored: ReturnType<typeof readComposerRouteDraft>,
): ComposerPreviewCopy | null {
  const preview = recovery.route.route;
  if (recovery.recoveredDraft?.provisionalStop || recovery.route === stored || !preview?.routeStale || !stored.route || !stored.pair) return null;
  const corroboratedSessionDate = recovery.sessionWins ? recovery.planDraft?.savedAt ?? null : null;
  if (!canCopyRecoveredRoute(corroboratedSessionDate, stored)) return null;
  // A stale record without proof keeps its rollback bytes when its stops already match.
  const storedPreview = stored.route.routeStale && !stored.route.groundingProof && !stored.route.createOperationKey
    ? composerRoutePreview(stored.route) : stored.route;
  return preview.savedAt !== stored.route.savedAt || composerRouteContent(preview) !== composerRouteContent(storedPreview)
    ? { route: preview, corroboratedSessionDate, originalPair: stored.pair } : null;
}

function selectRecoveredComposerIntake(recovery: ReturnType<typeof projectComposerRecovery> | null) {
  const base = recovery?.route.route ? skipRemainingPlanIntake(createPlanIntakeDraft()) : createPlanIntakeDraft();
  return {
    draft: recovery?.requestIntake ?? base,
    hasDurableDraft: recovery?.hasStoredIntake ?? false,
    intent: recovery?.intent ?? resolveRequestedPlanIntent(null, null, null),
  };
}

function acceptedAnchorForPlanDraft(anchor: ComposerHydration["acceptedAnchor"] | undefined, firstVenueId: string | undefined): StoredPlanDraft["acceptedAnchor"] {
  return anchor?.expiresAt && firstVenueId === anchor.venueId
    ? { ...anchor, expiresAt: anchor.expiresAt } : undefined;
}

function keepsProvisionalComposerIntake(input: {
  provisionalRequest: boolean;
  routeSorted: boolean;
  hasRequestWork: boolean;
  conciergeQuery: string;
  recoveredQuery: string;
  startTime: string;
  recoveredRequestStart: string;
  wizardChosen: boolean;
  recoveredDraft: StoredPlanDraft | null;
}): boolean {
  const { provisionalRequest, routeSorted, hasRequestWork, conciergeQuery, recoveredQuery,
    startTime, recoveredRequestStart, wizardChosen, recoveredDraft } = input;
  return provisionalRequest && !routeSorted
    && !hasRequestWork && conciergeQuery === recoveredQuery && startTime === recoveredRequestStart
    && wizardChosen === (recoveredDraft?.entryMode === "wizard");
}

function composerSessionDraftForSave(
  fields: Pick<StoredPlanDraft, "title" | "creatorName" | "startTime" | "conciergeQuery" | "stops" | "requestIntake" | "explicitNightContext" | "requestedStopCountSource" | "entryMode" | "handPickedVenueId" | "handPickedSource" | "cityId">,
  input: {
    provisionalStop: boolean;
    retainedPreview: ReturnType<typeof retainedComposerPreviewForSave>;
    routeStale: boolean;
    routeSaveRevoked: boolean;
    keepRevocation: boolean;
    routeReference: StoredPlanDraft["routeReference"];
    requestedStopCount: StoredPlanDraft["requestedStopCount"];
    persistedAcceptedAnchor: StoredPlanDraft["acceptedAnchor"];
  },
): StoredPlanDraft {
  const { provisionalStop, retainedPreview, routeStale, routeSaveRevoked,
    keepRevocation, routeReference, requestedStopCount, persistedAcceptedAnchor } = input;
  return {
    ...fields,
    ...(provisionalStop ? { provisionalStop: true } : {}),
    routeReference: retainedPreview?.routeReference ?? (routeStale || routeSaveRevoked || keepRevocation ? null : routeReference),
    ...(requestedStopCount !== undefined ? { requestedStopCount } : {}),
    ...(persistedAcceptedAnchor ? { acceptedAnchor: persistedAcceptedAnchor } : {}),
  };
}

function pendingComposerAcceptanceTime(
  handoff: ComposerHydration | null,
  anchor: StoredPlanDraft["acceptedAnchor"],
  previousSession: ReturnType<typeof readPlanDraftEnvelope>,
): number | null {
  if (!anchor || !handoff?.acceptedIntentAt) return null;
  const savedAnchor = previousSession?.draft.acceptedAnchor;
  if (savedAnchor?.venueId === anchor.venueId && savedAnchor.source === anchor.source
    && savedAnchor.expiresAt === anchor.expiresAt) return null;
  return Date.parse(handoff.acceptedIntentAt);
}

function samePlanRequest(left: StoredPlanDraft, right: StoredPlanDraft | null | undefined): boolean {
  return Boolean(right && JSON.stringify(cleanNightContextPatch(left.explicitNightContext)) === JSON.stringify(cleanNightContextPatch(right.explicitNightContext))
    && (["title", "creatorName", "startTime", "conciergeQuery", "requestedStopCount", "requestedStopCountSource", "acceptedAnchor", "entryMode", "provisionalStop"] as const)
    .every((field) => JSON.stringify(left[field]) === JSON.stringify(right[field])));
}

function savedSessionRequestChanged(draft: StoredPlanDraft, session: ReturnType<typeof readPlanDraftEnvelope>, intake: ReturnType<typeof readPlanIntakeDraftWithMetadata>): boolean {
  if (!session || samePlanRequest(draft, session.draft)) return false;
  return !intake || Date.parse(session.savedAt ?? "") >= Date.parse(intake.savedAt);
}

function samePlanIntake(left: PlanIntakeDraft, right: PlanIntakeDraft): boolean {
  return left.completed === right.completed && (left.completed || left.currentStep === right.currentStep)
    && JSON.stringify(left.settledSteps) === JSON.stringify(right.settledSteps)
    && JSON.stringify(left.skippedSteps) === JSON.stringify(right.skippedSteps)
    && left.answers.stopCount === right.answers.stopCount
    && left.answers.stopCountSource === right.answers.stopCountSource
    && JSON.stringify(planIntakeHandoff(left)) === JSON.stringify(planIntakeHandoff(right));
}

function savedIntakeRequestChanged(intake: ReturnType<typeof readPlanIntakeDraftWithMetadata>, session: ReturnType<typeof readPlanDraftEnvelope>, recovered: PlanIntakeDraft): boolean {
  if (!intake || samePlanIntake(intake.draft, recovered)) return false;
  return !session || Date.parse(intake.savedAt) >= Date.parse(session.savedAt ?? "");
}

function composerRequestMutated(input: {
  actualMutation: boolean;
  routeChanged: boolean;
  hasRequestWork: boolean;
  recoveredDraft: StoredPlanDraft | null;
  sessionDraft: StoredPlanDraft;
  recoveredRequest: StoredPlanDraft;
  previousIntake: ReturnType<typeof readPlanIntakeDraftWithMetadata>;
  previousSession: ReturnType<typeof readPlanDraftEnvelope>;
  recoveredIntake: PlanIntakeDraft;
  sameIntake: boolean | null;
}): boolean {
  return input.actualMutation && (input.routeChanged || input.hasRequestWork || Boolean(input.recoveredDraft
    && savedIntakeRequestChanged(input.previousIntake, input.previousSession, input.recoveredIntake) && !input.sameIntake)
    || Boolean(input.recoveredDraft && savedSessionRequestChanged(input.sessionDraft, input.previousSession, input.previousIntake))
    || !samePlanRequest(input.sessionDraft, input.recoveredRequest));
}

function normalizedComposerRoute(routeDraft: StoredRouteDraft | null): StoredRouteDraft | null {
  return parsePlanRouteDraft(JSON.stringify({ ...routeDraft, savedAt: undefined }));
}

function composerRouteContent(routeDraft: StoredRouteDraft | null): string {
  return JSON.stringify(normalizedComposerRoute(routeDraft));
}

function planRequestSaveTime(editTime: number | null, now: number, input: {
  routeSavedAt: string | undefined;
  sameRequest: boolean;
  previousSession: ReturnType<typeof readPlanDraftEnvelope>;
  sameIntake: boolean | null;
  previousIntake: ReturnType<typeof readPlanIntakeDraftWithMetadata>;
  acceptedIntentTime: number | null;
}): number {
  const { routeSavedAt, sameRequest, previousSession, sameIntake, previousIntake, acceptedIntentTime } = input;
  const savedTimes = [
    Date.parse(routeSavedAt ?? ""),
    sameRequest && previousSession ? Date.parse(previousSession.savedAt ?? "") : NaN,
    sameIntake ? Date.parse(previousIntake?.savedAt ?? "") : NaN,
    acceptedIntentTime ?? NaN,
  ];
  if (editTime !== null) return editTime;
  const dated = savedTimes.filter(Number.isFinite);
  return !dated.length ? now : Math.max(...dated);
}

function persistComposerRouteDraft(
  routeDraft: StoredRouteDraft,
  mayWrite: boolean,
  passivePreview: ComposerPreviewCopy | null,
  owner: ComposerRequestOwner | null,
  replacing: boolean,
) {
  const hasRouteDetails = planRouteHasDetails(routeDraft, replacing);
  const routeStorage = composerAcceptanceStorage(safeLocalStorage(), owner, "local");
  let routeSaved = false;
  let previewSaved = false;
  if (hasRouteDetails || routeDraft.routeStale) {
    const storedRecovery = readComposerRouteDraft();
    const stored = storedRecovery.route;
    const storedTime = Date.parse(stored?.savedAt ?? "");
    const copyTime = Date.parse(routeDraft.savedAt ?? "");
    const newerStoredRoute = Number.isFinite(storedTime) && (!Number.isFinite(copyTime) || storedTime > copyTime);
    const mayReplaceStoredRoute = !passivePreview || canCopyRecoveredRoute(
      passivePreview.corroboratedSessionDate, storedRecovery, passivePreview.originalPair,
    );
    previewSaved = !hasRouteDetails && !storedRecovery.ambiguous && Boolean(stored && stored.stops.length === routeDraft.stops.length
      && stored.stops.every((stop, index) => stop.venueId === routeDraft.stops[index]?.venueId
        && stop.venueName === routeDraft.stops[index]?.venueName));
    try {
      if (routeStorage && mayWrite && mayReplaceStoredRoute && !newerStoredRoute && (hasRouteDetails || !previewSaved || stored?.savedAt)) {
        routeStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({
          savedAt: routeDraft.savedAt,
          ...routeDraft,
          explicitNightContext: Object.values(routeDraft.explicitNightContext ?? {}).some((value) => value !== undefined)
            ? routeDraft.explicitNightContext : undefined,
        }));
      }
    } catch {
    }
    const remaining = readComposerRouteDraft().route;
    previewSaved = previewSaved && JSON.stringify(remaining) === JSON.stringify(stored);
    routeSaved = Boolean(remaining && remaining.savedAt === routeDraft.savedAt
      && composerRouteContent(remaining) === composerRouteContent(routeDraft));
  }
  return { hasRouteDetails, routeSaved, previewSaved, routeReference: composerRouteReference(routeDraft, routeSaved) };
}

function composerRouteReference(routeDraft: StoredRouteDraft, saved: boolean): StoredPlanDraft["routeReference"] {
  const stored = saved ? readComposerRouteDraft().envelope : null;
  return stored && stored.savedAt && !stored.value.routeStale && !routeDraft.routeStale
    && stored.savedAt === routeDraft.savedAt && stored.value.operationKey === routeDraft.createOperationKey
    && stored.value.operationKey && stored.value.groundingProof
    ? { savedAt: stored.savedAt, operationKey: stored.value.operationKey } : undefined;
}

function releasedComposerRouteReference(
  release: ComposerGeneratedRelease | null,
  previousSession: ReturnType<typeof readPlanDraftEnvelope>,
  writtenSession: PlanDraftWriteResult,
  saved: { routeChanged: boolean; routeSaved: boolean; savedAt: string | undefined },
): StoredPlanDraft["routeReference"] {
  if (!release || !saved.routeChanged || !saved.routeSaved || writtenSession.v1 || writtenSession.v2
    || previousSession?.draft.provisionalSavedAt !== release.provisionalSavedAt) return undefined;
  const { pair, envelope, ambiguous } = readComposerRouteDraft();
  return pair && envelope?.savedAt && !ambiguous && envelope.savedAt === saved.savedAt
    && envelope.value.operationKey === release.operationKey && isProoflessReleasedRoute(envelope.value)
    ? { savedAt: envelope.savedAt, operationKey: release.operationKey } : undefined;
}

type ComposerRouteCopy = {
  identity: string;
  content: string;
  savedAt: string | undefined;
  generation: number;
  pending: boolean;
};

function saveComposerRouteCopy(
  routeDraft: StoredRouteDraft,
  routeCopy: { current: ComposerRouteCopy },
  input: {
    savedAt: number;
    successfulGeneration: number;
    actualMutation: boolean;
    preserveStoredDrafts: boolean;
    replacing: boolean;
    recoveredRouteDraft: StoredRouteDraft | null;
    recoveredPreviewToCopy: ComposerPreviewCopy | null;
    owner: ComposerRequestOwner | null;
  },
) {
  const { savedAt, successfulGeneration, actualMutation, preserveStoredDrafts, recoveredRouteDraft, recoveredPreviewToCopy } = input;
  const passivePreview = !actualMutation && routeCopy.current.pending ? recoveredPreviewToCopy : null;
  const { stops, planAnchor, nightContext } = routeDraft;
  const identity = JSON.stringify({ stops, planAnchor, nightContext });
  const content = composerRouteContent(routeDraft);
  const generationChanged = successfulGeneration !== routeCopy.current.generation;
  const routeChanged = stops.length > 0 && (identity !== routeCopy.current.identity || generationChanged);
  let mayWrite = content !== routeCopy.current.content || routeCopy.current.pending;
  if (routeChanged) {
    const routeSavedAt = actualMutation || generationChanged
      ? new Date(savedAt).toISOString() : routeCopy.current.savedAt;
    routeCopy.current = { identity, content, savedAt: routeSavedAt, generation: successfulGeneration, pending: false };
    mayWrite = true;
  }
  routeCopy.current.content = content;
  routeCopy.current.pending = false;
  const mayPersistRoute = stops.length > 0 && (!preserveStoredDrafts || recoveredRouteDraft || successfulGeneration > 0);
  const routeToRead = passivePreview?.route ?? { ...routeDraft, savedAt: routeCopy.current.savedAt };
  const mayWriteRoute = actualMutation ? mayWrite : passivePreview !== null;
  const saved = mayPersistRoute
    ? persistComposerRouteDraft(routeToRead, mayWriteRoute, passivePreview, input.owner, input.replacing)
    : { hasRouteDetails: false, routeSaved: false, previewSaved: false, routeReference: undefined };
  return { routeChanged, ...saved };
}

function readRetainedComposerPreview(
  routeDraft: StoredRouteDraft,
  reference: NonNullable<StoredPlanDraft["routeReference"]>,
  intake: ReturnType<typeof readPlanIntakeDraftWithMetadata>,
) {
  const stored = readComposerRouteDraft();
  const envelope = stored.envelope;
  const previewSaved = Boolean(stored.pair && !stored.ambiguous && envelope
    && (envelope.value.routeStale || isProoflessReleasedRoute(envelope.value))
    && envelope.value.groundingProof === null && envelope.savedAt === reference.savedAt
    && envelope.value.operationKey === reference.operationKey
    && composerStopIdentity(envelope.value.stops) === composerStopIdentity(routeDraft.stops));
  // Older writers kept explicit inputs in V1 alone. Use the current validated
  // route for that fallback, so a replaced record cannot certify this edit.
  const context = intake?.explicitNightContext
    ?? (previewSaved && envelope?.legacy ? stored.route?.explicitNightContext : undefined);
  const matchesIntake = intake?.routeReference?.savedAt === reference.savedAt
    && intake.routeReference.operationKey === reference.operationKey
    && JSON.stringify(context) === JSON.stringify(cleanNightContextPatch(routeDraft.explicitNightContext) ?? undefined);
  return {
    routeChanged: false, hasRouteDetails: false, routeSaved: false, previewSaved,
    routeReference: previewSaved && matchesIntake ? reference : undefined,
  };
}

function retainedComposerPreviewForSave(
  routeDraft: StoredRouteDraft,
  input: {
    reference: NonNullable<StoredPlanDraft["routeReference"]> | null;
    routeSorted: boolean;
    routeSaveRevoked: boolean;
    successfulGeneration: number;
    hasRequestWork: boolean;
    conciergeQuery: string;
    recoveredQuery: string;
    startTime: string;
    recoveredStartTime: string;
    wizardChosen: boolean;
    recoveredDraft: StoredPlanDraft | null;
    recoveredRouteDraft: StoredRouteDraft | null;
    sameIntake: boolean | null;
    previousIntake: ReturnType<typeof readPlanIntakeDraftWithMetadata>;
  },
) {
  return input.reference && input.routeSorted && routeDraft.routeStale && !input.routeSaveRevoked
    && !input.successfulGeneration && !input.hasRequestWork && input.conciergeQuery === input.recoveredQuery
    && input.startTime === input.recoveredStartTime && input.wizardChosen === (input.recoveredDraft?.entryMode === "wizard")
    && composerRouteContent(routeDraft) === composerRouteContent(input.recoveredRouteDraft)
    ? readRetainedComposerPreview(routeDraft, input.reference, input.sameIntake ? input.previousIntake : null)
    : null;
}

function canSaveRecoveredComposerDraft(
  stops: DraftStop[],
  preserveStoredDrafts: boolean,
  recoveredRouteDraft: StoredRouteDraft | null,
  acceptedIntentTime: number | null,
  recoveredPreviewReference: StoredPlanDraft["routeReference"],
): boolean {
  return !recoveredPreviewReference && stops.length > 0 && !preserveStoredDrafts && Boolean(recoveredRouteDraft || acceptedIntentTime !== null);
}

function canSaveRecoveredComposerRequest(
  requestAmbiguous: boolean,
  routeSavedAt: string | undefined,
  acceptedIntentTime: number | null,
): boolean {
  return !requestAmbiguous && (routeSavedAt !== undefined || acceptedIntentTime !== null);
}

function persistComposerIntake(
  draft: PlanIntakeDraft,
  savedAt: number,
  request: StoredPlanDraft,
  actualMutation: boolean,
  input: {
    retainedPreview: ReturnType<typeof retainedComposerPreviewForSave>;
    hasDurableIntakeDraft: boolean;
    hasRequestWork: boolean;
    previousIntake: ReturnType<typeof readPlanIntakeDraftWithMetadata>;
    requestedStopCount: PlanStopCount | undefined;
    owner: ComposerRequestOwner | null;
  },
): boolean {
  if (!ownsAcceptance(input.owner)) return false;
  return !input.retainedPreview && (input.hasDurableIntakeDraft || input.hasRequestWork || (!input.previousIntake && input.requestedStopCount !== undefined))
    ? actualMutation && writePlanIntakeDraft(draft, composerAcceptanceStorage(safeLocalStorage(), input.owner, "local"), savedAt, request.routeReference, request.explicitNightContext)
    : false;
}

function preserveComposerRouteRevocation(
  routeSorted: boolean,
  recoveredDraft: StoredPlanDraft | null,
  previousIntake: ReturnType<typeof readPlanIntakeDraftWithMetadata>,
): boolean {
  return !routeSorted && (recoveredDraft?.routeReference === null || previousIntake?.routeReference === null);
}

type ComposerDraftSaveFailure = "all" | "route" | "route-details" | "description" | "request" | null;

function composerStopIdentity(stops: StoredPlanDraft["stops"]): string {
  return JSON.stringify(stops.map(({ venueId, venueName }) => venueId ? { venueId } : { venueName }));
}

function unseenPlanKeys({ route, envelope, conflicting }: ReturnType<typeof readComposerRouteDraft>, recovery: ReturnType<typeof projectComposerRecovery>): string[] {
  const shown = route?.stops.length && composerStopIdentity(route.stops) === composerStopIdentity(recovery.route.route?.stops ?? []);
  if (shown) return !envelope || envelope.legacy ? [PLAN_ROUTE_DRAFT_V2_KEY] : conflicting ? [PLAN_ROUTE_DRAFT_KEY] : [];
  return [PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, ...(route?.stops.length && recovery.intakeDraft === null ? [PLAN_INTAKE_STORAGE_KEY] : [])];
}

function composerRouteRecoveryContent(routeDraft: StoredRouteDraft): string {
  const route = normalizedComposerRoute(routeDraft);
  return JSON.stringify(route && {
    ...route,
    stops: route.stops.map((stop) => ({ ...stop, venueName: stop.venueId ? "" : stop.venueName })),
  });
}

function composerRouteDetailsRecovered(
  expected: StoredRouteDraft,
  routeSorted: boolean,
  recovery: ReturnType<typeof projectComposerRecovery>,
): boolean {
  if (!routeSorted) return true;
  const selected = recovery.route.route;
  if (expected.routeStale) return selected?.routeStale ?? Boolean(recovery.recoveredDraft?.stops.length);
  return Boolean(selected && selected.savedAt === expected.savedAt
    && composerRouteRecoveryContent(selected) === composerRouteRecoveryContent(expected));
}

function certifyComposerRecovery(input: {
  draft: StoredPlanDraft;
  intakeDraft: PlanIntakeDraft;
  routeDraft: StoredRouteDraft;
  routeSorted: boolean;
  records: Omit<Parameters<typeof recoverPlanDrafts>[0], "route">;
}) {
  const { draft, intakeDraft, routeDraft, routeSorted, records } = input;
  const recovery = projectComposerRecovery({
    ...records,
    planningIntent: readPlanningIntent({ cleanupInvalid: false }),
  }, readComposerRouteDraft());
  const { recoveredDraft, handoff, intent } = recovery;
  const fields = initialComposerDraftFields(handoff, recoveredDraft);
  const startTime = typeof fields.startTime === "function" ? fields.startTime() : fields.startTime;
  const stops = initialPlanManualArrivalStops({ routeStops: recovery.route.route?.stops ?? null, recoveredDraft, arrival: resolvePlanManualArrival({ requested: false, planningIntent: null, recoveredDraft, handoff }) });
  const recoveredRequest: StoredPlanDraft = {
    ...fields,
    startTime,
    stops,
    conciergeQuery: intent.conciergeQuery,
    requestedStopCount: intent.stopCount,
    requestedStopCountSource: intent.stopCountSource,
    explicitNightContext: intent.explicitNightContext,
    entryMode: recoveredDraft?.entryMode,
    provisionalStop: recoveredDraft?.provisionalStop,
    acceptedAnchor: acceptedAnchorForPlanDraft(handoff?.acceptedAnchor, stops[0]?.venueId),
  };
  const recoveredIntake = initialComposerIntake(selectRecoveredComposerIntake(recovery).draft,
    intent.stopCount, intent.stopCountSource, startTime);
  const requestSaved = samePlanRequest(draft, recoveredRequest) && samePlanIntake(intakeDraft, recoveredIntake);
  const descriptionLost = Boolean(draft.conciergeQuery.trim()) && draft.conciergeQuery !== recoveredRequest.conciergeQuery;
  const requestLoss = requestSaved ? null : descriptionLost ? "description" as const : "request" as const;
  const stopsLost = composerStopIdentity(routeDraft.stops) !== composerStopIdentity(stops);
  const routeDetailsLost = !stopsLost && !composerRouteDetailsRecovered(routeDraft, routeSorted, recovery);
  return { requestLoss, stopsLost, routeDetailsLost };
}

function readComposerIntakeForSave(): ReturnType<typeof readPlanIntakeDraftWithMetadata> {
  try {
    return parsePlanIntakeDraftWithMetadata(safeLocalStorage()?.getItem(PLAN_INTAKE_STORAGE_KEY) ?? null);
  } catch {
    return null;
  }
}

function composerRequestSaveStatus(input: {
  draft: StoredPlanDraft;
  intakeDraft: PlanIntakeDraft;
  writtenSession: { v1: boolean; v2: boolean };
  writtenIntake: boolean;
  savedAt: number;
  routeDraft: StoredRouteDraft;
  routeSorted: boolean;
  actualMutation: boolean;
  requestChanged: boolean;
  retainsPreview: boolean;
}) {
  const { draft, intakeDraft, writtenSession, writtenIntake, savedAt, routeDraft, routeSorted } = input;
  const { routeStale } = routeDraft;
  const canonicalRequest = (value: StoredPlanDraft) => {
    const canonical = canonicalPlanDraftForWrite(value, Date.now());
    return JSON.stringify(canonical && { ...canonical, provisionalSavedAt: undefined });
  };
  const canonical = canonicalRequest(draft);
  const { plan: envelope, legacyDraft, legacyDraftMissing } = readComposerSessionDraft();
  let v2Draft = envelope?.draft;
  if (!input.actualMutation && v2Draft && !v2Draft.requestIntake) v2Draft = { ...v2Draft, requestIntake: draft.requestIntake };
  if (routeStale && draft.routeReference === null && v2Draft && v2Draft.routeReference === undefined
    && envelope?.savedAt === new Date(savedAt).toISOString()) v2Draft = { ...v2Draft, routeReference: null };
  let legacy = legacyDraft;
  if (!input.actualMutation && legacy && !legacy.requestIntake) legacy = { ...legacy, requestIntake: draft.requestIntake };
  const v1 = Boolean(legacy && canonicalRequest(legacy) === canonical);
  const intake = readComposerIntakeForSave();
  const sessionWrite = {
    v1: writtenSession.v1 || v1,
    v2: writtenSession.v2 || Boolean(envelope && !envelope.legacy && v2Draft && canonicalRequest(v2Draft) === canonical),
  };
  const matchingIntake = intake && samePlanIntake(intakeDraft, intake.draft) && (input.retainsPreview && draft.routeReference
    ? Boolean(readRetainedComposerPreview(routeDraft, draft.routeReference, intake).routeReference)
    : JSON.stringify(intake.routeReference) === JSON.stringify(draft.routeReference)
      && JSON.stringify(intake.explicitNightContext) === JSON.stringify(cleanNightContextPatch(draft.explicitNightContext) ?? undefined));
  const certificate = input.requestChanged
    ? certifyComposerRecovery({ draft, intakeDraft, routeDraft, routeSorted, records: { plan: envelope, legacyDraft, legacyDraftMissing, intake } })
    : null;
  return { sessionWrite, intakeSaved: writtenIntake || Boolean(matchingIntake), certificate };
}

function composerDraftSaveFailure(input: {
  hasRequestWork: boolean;
  sessionWrite: { v1: boolean; v2: boolean };
  intakeSaved: boolean;
  hasStops: boolean;
  routeSaved: boolean;
  previewSaved: boolean;
  hasRouteDetails: boolean;
  certificate: ReturnType<typeof certifyComposerRecovery> | null;
}): ComposerDraftSaveFailure {
  const { v1, v2 } = input.sessionWrite;
  if ((input.hasRequestWork || input.hasStops) && !v1 && !v2 && !input.intakeSaved) return "all";
  if (input.certificate?.stopsLost) return "route";
  if (input.certificate?.routeDetailsLost) return "route-details";
  if (input.hasStops && !input.routeSaved && !input.previewSaved && (input.hasRouteDetails || (!v1 && !v2))) {
    return v1 && v2 ? "route-details" : "route";
  }
  return input.certificate?.requestLoss ?? null;
}

export function nightAreaMapHref(area: NightArea): import("next").Route {
  return `/map?q=${encodeURIComponent(area.name)}`;
}

export const PLAN_INTAKE_CONFLICT_SERVER =
  "Plan intake skipped steps conflict with supplied answers.";
export const PLAN_INTAKE_CONFLICT_READER =
  "The earlier route is still here. Start again or keep it.";
export const PLAN_INTAKE_CONFLICT_NO_ROUTE =
  "That answer clashed with an earlier step. Start again from the first question.";
export function errorMessageFromBody(body: unknown, fallback: string): string {
  // Concierge / plan generate scarcity must stay the server's sentence. Never
  // replace a grounded 422 with a softer invented route or a generic shrug.
  if (!body || typeof body !== "object") return errorMessageFrom(body, fallback);
  const error = (body as { error?: unknown }).error;
  if (error && typeof error === "object") {
    const structuredError = error as { code?: unknown; message?: unknown };
    if (
      structuredError.code === "NIGHT_AREA_ROUTE_NOT_READY" ||
      structuredError.code === "DISTRICT_ROUTE_NOT_READY"
    ) {
      const payload = body as {
        nightArea?: { id?: unknown };
        district?: { id?: unknown };
      };
      const areaId = payload.nightArea?.id ?? payload.district?.id;
      const area = NIGHT_AREAS.find((candidate) => candidate.slug === areaId);
      const areaName = area?.name ?? "This area";
      return `${areaName} is not ready for route planning yet. We're still checking this area before planning a night. Choose another area to continue.`;
    }
    if (
      structuredError.code === "PLAN_INTAKE_MALFORMED"
      && structuredError.message === PLAN_INTAKE_CONFLICT_SERVER
    ) {
      return PLAN_INTAKE_CONFLICT_READER;
    }
  }
  const raw = errorMessageFrom(body, fallback);
  return raw === PLAN_INTAKE_CONFLICT_SERVER ? PLAN_INTAKE_CONFLICT_READER : raw;
}

const NO_VENUES_MATCHED = "No venues matched that ask. Try a nearby area or a broader mood.";
const PRIVATE_PREVIEW_STATUS = "Private until you lock it in.";

/**
 * An anchor conflict answers HTTP 200 with no Stops, so the empty-route branch
 * would otherwise print "No venues matched that ask" over the server's own
 * sentence about the accepted pub. The server sentence is the only one that
 * names what is actually in the way, so it wins whenever the outcome says so.
 */
export function anchorConflictMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const payload = body as { outcome?: unknown; message?: unknown };
  if (payload.outcome !== "anchor-conflict") return null;
  const message = typeof payload.message === "string" ? payload.message.trim() : "";
  return message || "We could not build a route from that pub right now. Try a different pub.";
}

function acceptedStop1SwapLabel(venueName: string): string {
  return `${venueName} is the accepted Stop 1. Swap is not available.`;
}

function acceptedStop1RemoveLabel(venueName: string): string {
  return `${venueName} is the accepted Stop 1. Remove is not available.`;
}

function planComposerShowsDescribeFirst(input: {
  heldVenueId: string | null;
  completed: boolean;
  entryMode: "describe" | "wizard";
}): boolean {
  return !input.heldVenueId && !input.completed && input.entryMode === "describe";
}

function planComposerShowsIntake(input: {
  heldVenueId: string | null;
  completed: boolean;
  entryMode: "describe" | "wizard";
}): boolean {
  if (input.heldVenueId && !input.completed) return false;
  return input.completed || input.entryMode === "wizard";
}

function focusPlanRouteStatus(root: ParentNode | Document = document): void {
  const status = root.querySelector("#plan-route-status");
  if (!(status instanceof HTMLElement)) return;
  status.tabIndex = -1;
  status.focus();
}

/** Reduced motion means no glide, never no move: the viewport still lands on
 *  the route, it just jumps there. */
function planRouteRevealBehavior(reducedMotion: boolean): ScrollBehavior {
  return reducedMotion ? "auto" : "smooth";
}

/**
 * Feedback can land below the fold after generation or Tune dismissal.
 * Reveal and focus the error first so a failed request cannot appear silent.
 * Errors move immediately, even when ordinary route feedback uses smooth scrolling.
 */
function revealPlanRouteStatus(): void {
  const status = document.querySelector("#plan-composer-error") ?? document.querySelector("#plan-route-status");
  if (!(status instanceof HTMLElement) || !status.textContent?.trim()) return;
  const reduce =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const target = status.id === "plan-route-status" ? status.closest(".planResult") ?? status : status;
  target.scrollIntoView?.({
    behavior: status.id === "plan-composer-error" ? "instant" : planRouteRevealBehavior(reduce),
    block: "start",
  });
  status.tabIndex = -1;
  status.focus({ preventScroll: true });
}

export type PlanLockValidationInput = {
  title: string;
  creatorName: string;
  startTime: string;
  completeStopCount: number;
  visibleStopCount: number;
  groundingProof?: string | null;
  singleStopVenueId?: string | null;
  planAnchor?: GeneratedPlanAnchor | null;
};

export function isMatchingAnchorOnlyPlan(input: {
  groundingProof?: string | null;
  completeStopCount: number;
  singleStopVenueId?: string | null;
  planAnchor?: GeneratedPlanAnchor | null;
}): boolean {
  return Boolean(
    input.groundingProof
    && input.completeStopCount === 1
    && input.singleStopVenueId
    && input.planAnchor?.outcome === "anchor-only"
    && input.planAnchor.venueId === input.singleStopVenueId,
  );
}

/**
 * The ONE owner of when Plan spends or keeps the crawl an ask drafted
 * (lib/palPlanHandoff.ts). `held` is the draft the mount read; the session
 * copy is the fallback for a draft that read has not reached yet. Every
 * generation spends what is held, so a changed question discards the draft
 * for good. `giveBack` is the only way it returns: a generation that fails
 * while this composer still owns the planning request holds it again, so
 * "Make a plan" retries the same ask with the same pubs.
 */
function takePalDraft(
  held: { current: PalPlanDraft | null },
  query: string, viewerId: string | null | undefined,
): { draft: PalPlanDraft | null; giveBack: (owner: ComposerRequestOwner | null) => void } {
  let draft = held.current && palDraftAnswers(held.current, query) ? held.current : null;
  if (!draft && !held.current) {
    try {
      const store = safeSessionStorage();
      draft = palPlanDraftFor(readTabOwnedAskPlanDraft(store, viewerId).raw, query);
      if (draft) store?.removeItem(ASK_PLAN_DRAFT_STORAGE_KEY);
    } catch {
      draft = null;
    }
  }
  held.current = null;
  return {
    draft,
    giveBack: (owner) => {
      if (draft && ownsAcceptance(owner)) held.current = draft;
    },
  };
}

/**
 * POST /api/plans/generate once per attempt until one is taken. The attempts
 * always end with the plain ask, which is always taken, so its own success or
 * error reads as it always did.
 */
async function requestPlanGeneration(
  draft: PalPlanDraft | null,
  attempts: readonly PalDraftAttempt[],
  bodyFor: (attempt: PalDraftAttempt) => unknown,
  signal: AbortSignal,
): Promise<{ response: Response; body: unknown; attempt: PalDraftAttempt }> {
  let last: { response: Response; body: unknown; attempt: PalDraftAttempt } | null = null;
  for (const attempt of attempts) {
    signal.throwIfAborted();
    const response = await fetch("/api/plans/generate", {
      signal,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bodyFor(attempt)),
    });
    const body = await readApiJson(response);
    signal.throwIfAborted();
    last = { response, body, attempt };
    // A refused keeping attempt hands over to the next; the plain ask's own
    // refusal is the answer, and the caller reads its error as it always did.
    // A timeout, rate limit or server fault ends the attempts as that error.
    if (palDraftAttemptsStopAt(response.status)) break;
    if (!response.ok && attempt.keeps !== "none") continue;
    if (palDraftAttemptKept(attempt, draft, response.ok, body as { outcome?: unknown; stops?: unknown } | null)) break;
  }
  if (!last) throw new Error("PUBMAXX could not sort this one.");
  return last;
}

export { composerCreatePayload } from "@/lib/planComposerHandoff";

export { planComposerVenueIndexPath } from "@/lib/planDestinationCity";

export const PLAN_START_TIME_HINT = "Choose a valid future start time.";
const PLAN_START_TIME_ERROR = "Choose a valid future London start time.";

/**
 * The line under "Lock it in" while the button cannot be used yet. The button
 * stays tappable (aria-disabled) so the tap itself explains and moves focus;
 * this line says the same thing before the tap. Null once nothing is missing,
 * and while a request is in flight the button's own label carries the state.
 */
export function planLockHint({
  validation,
  busy,
  distinctStops,
  stopCountError,
  routeStale,
  startTimeIsValid,
}: {
  validation: { message: string; focus: "name" | null } | null;
  busy: boolean;
  distinctStops: boolean;
  stopCountError: string | null;
  routeStale: boolean;
  startTimeIsValid: boolean;
}): string | null {
  if (busy) return null;
  if (routeStale) return "Refresh the route before locking it in.";
  if (validation) return validation.message;
  if (!distinctStops) return PLAN_DISTINCT_STOPS_ERROR;
  if (stopCountError) return stopCountError;
  if (!startTimeIsValid) return PLAN_START_TIME_HINT;
  return null;
}

export const PLAN_DISTINCT_STOPS_ERROR = "Choose distinct venues for every stop.";

/** A generated plan locks only with the stop count it was generated for. */
export function planStopCountLockError(
  requiredStopCount: unknown,
  completeStopCount: number,
): string | null {
  if (completeStopCount === normalizePlanStopCount(requiredStopCount)) return null;
  return `This plan needs exactly ${planStopCountPhrase(requiredStopCount)}.`;
}

export function planLockValidationError({
  title,
  creatorName,
  startTime,
  completeStopCount,
  visibleStopCount,
  groundingProof = null,
  singleStopVenueId = null,
  planAnchor = null,
}: PlanLockValidationInput): { message: string; focus: "name" | null } | null {
  if (!title.trim()) {
    return { message: "Give this plan a title before locking it in.", focus: null };
  }
  if (completeStopCount !== visibleStopCount) {
    return { message: "Choose a venue for every visible stop.", focus: null };
  }
  const missingName = !creatorName.trim();
  const missingTime = !startTime;
  const missingStops = completeStopCount === 0;
  if (!missingName && !missingTime && !missingStops) {
    // The guard is about the ANCHOR-ONLY DRAFT, never about the count. One Stop
    // is an ordinary requested size now (lib/planStopCount.ts), so refusing
    // every proof-carrying one-Stop composer would refuse the meetup the
    // drinker deliberately asked for. What may not be locked is an anchor-only
    // draft standing over some pub other than the one it was minted for.
    const anchorOnlyDraft = Boolean(groundingProof) && planAnchor?.outcome === "anchor-only";
    if (
      anchorOnlyDraft
      && !isMatchingAnchorOnlyPlan({
        groundingProof,
        completeStopCount,
        singleStopVenueId,
        planAnchor,
      })
    ) {
      return {
        message: "Sort this pub again before locking it in.",
        focus: null,
      };
    }
    return null;
  }
  if (missingName && !missingTime && !missingStops) {
    return { message: "Add your name.", focus: "name" };
  }
  return {
    message: "Add your name, a start time, and choose at least one venue from the list.",
    focus: missingName ? "name" : null,
  };
}

function nextEvening(): string {
  return defaultLondonStartInput();
}

/**
 * A start at or before now belongs to a night that began without this plan.
 * The lock refuses it, so a request never carries it: a recovered draft keeps
 * showing what was saved, and the next request takes the current default.
 */
function startHasPassed(input: string, now = Date.now()): boolean {
  const iso = londonDateTimeInputToIso(input);
  return iso !== null && Date.parse(iso) <= now;
}

/**
 * The name of the night the late default stepped over, for the one-tap choice
 * beside the field: null whenever `tonightLondonStartInput` has no slot left
 * to offer. Read on every render, and the slot itself read again on the tap,
 * never latched - a quarter-hour held from mount is a moment that has passed
 * by the time a reader has described a night and sorted it, and the lock
 * refuses a start in the past. The tap writes that fresh slot or nothing: a
 * control may not write a night its own label does not name.
 */
function tonightChoiceLabel(): string | null {
  const value = tonightLondonStartInput();
  return value === null ? null : routeStartLabel(value);
}

function unsupportedPatchForCurrentGenerator(
  draft: PlanIntakeDraft,
  contextPatch: Partial<NightContext>,
): NightPatch | null {
  if (!draft.answers.area || contextPatch.nightArea) return null;
  return resolveNightPatch(draft.answers.area);
}

function canSortPlan(
  query: string,
  contextPatch: Partial<NightContext>,
  currentContext: NightContext | null,
  unsupportedPatch: NightPatch | null,
): boolean {
  if (unsupportedPatch) return false;
  return [query.trim(), contextPatch.nightArea, currentContext].some(Boolean);
}

function conciergeStatusText(
  sorting: boolean,
  unsupportedPatch: NightPatch | null,
  note: string,
): string {
  if (sorting) return "Finding pubs…";
  if (unsupportedPatch) {
    return `${unsupportedPatch.label} is saved. We can't build an exact route for this patch yet. Pick another area to build the route now.`;
  }
  return note;
}

type ComposerDraftFields = {
  title: string;
  creatorName: string;
  startTime: string | (() => string);
};

/**
 * Prefer arbitrated accepted context when the handoff is present. The ?? chain
 * keeps generic Plan values when no accepted context exists.
 * `startTime` keeps the bare `nextEvening` function reference (not a call) so
 * `useState` still lazily initialises it when neither source has a value.
 */
function initialComposerDraftFields(
  handoff: ComposerHydration | null,
  recoveredDraft: ReturnType<typeof parsePlanDraft>,
): ComposerDraftFields {
  const startTime = handoff?.startsAt ?? recoveredDraft?.startTime;
  return {
    title: handoff?.title ?? recoveredDraft?.title ?? DEFAULT_PLAN_COMPOSER_TITLE,
    creatorName: handoff?.creatorName ?? recoveredDraft?.creatorName ?? "",
    startTime: startTime?.endsWith("Z")
      ? londonDateTimeInputFromIso(startTime) ?? startTime : startTime ?? nextEvening,
  };
}

type ComposerRouteDraftFields = {
  nightContext: NightContext | null;
  routeNight: RouteNight | null;
  routeRevision: RouteRevision | null;
  routeStale: boolean;
  groundingProof: string | null;
  createOperationKey: string | null;
  planAnchor: GeneratedPlanAnchor | null;
  routeStatus: string;
};

function initialComposerRouteDraft(
  recoveredRouteDraft: StoredRouteDraft | null,
  arrivalStops: DraftStop[] | null,
): ComposerRouteDraftFields {
  // A pub that arrives from the map changes the route, so the old checks do not carry over.
  if (recoveredRouteDraft && arrivalStops && composerStopIdentity(arrivalStops) !== composerStopIdentity(recoveredRouteDraft.stops)) {
    const { planAnchor } = recoveredRouteDraft;
    return initialComposerRouteDraft({
      ...recoveredRouteDraft, groundingProof: null, createOperationKey: null,
      planAnchor: planAnchor?.venueId === arrivalStops[0]?.venueId ? planAnchor : null,
    }, null);
  }
  return {
    nightContext: recoveredRouteDraft?.nightContext ?? null,
    routeNight: recoveredRouteDraft?.routeNight ?? null,
    routeRevision: recoveredRouteDraft?.routeRevision ?? null,
    routeStale: recoveredRouteDraft?.routeStale ?? false,
    groundingProof: recoveredRouteDraft?.groundingProof ?? null,
    createOperationKey: recoveredRouteDraft?.createOperationKey ?? null,
    planAnchor: recoveredRouteDraft?.planAnchor ?? null,
    routeStatus: recoveredRouteDraft
      ? recoveredRouteDraft.routeStale
        ? "Recovered a route that needs refreshing before it can be locked."
        : PRIVATE_PREVIEW_STATUS
      : "",
  };
}

function reconcilePlanStart(draft: PlanIntakeDraft, value: string): PlanIntakeDraft {
  if (!draft.answers.timeWindow) return draft;
  const exactStartIso = londonDateTimeInputToIso(value, new Date());
  if (!exactStartIso) return reopenPlanIntakeStep({ ...draft, answers: { ...draft.answers, exactStartIso: null } }, "time-window");
  const current = PLAN_TIME_WINDOWS.find((option) => option.id === draft.answers.timeWindow);
  const option = current && planWindowContainsStart(current, exactStartIso) ? current
    : PLAN_TIME_WINDOWS.find((candidate) => planWindowContainsStart(candidate, exactStartIso));
  if (option?.id === draft.answers.timeWindow && exactStartIso === draft.answers.exactStartIso) return draft;
  const next = { ...draft, answers: { ...draft.answers, timeWindow: option?.id ?? null, exactStartIso: option ? exactStartIso : null } };
  return settlePlanIntakeStep({ ...next, currentStep: "time-window" }, { skip: !option });
}

function initialComposerIntake(
  intake: PlanIntakeDraft,
  count: PlanStopCount | undefined,
  source: PlanStopCountSource | undefined,
  startTime: string,
): PlanIntakeDraft {
  return reconcilePlanStart(applyPlanStopCount(intake, null, count, source).draft, startTime);
}

function tuneTimeAnswers(daypart: NightContext["daypart"], displayedStart: string, savedExactStartIso: string | null): Pick<PlanIntakeDraft["answers"], "timeWindow" | "exactStartIso"> {
  const option = PLAN_TIME_WINDOWS.find((window) => window.daypart === daypart);
  if (!option) return { timeWindow: null, exactStartIso: null };
  const now = new Date();
  const exactStartIso = resolveFutureLondonStartIso(displayedStart, savedExactStartIso, now)
    ?? londonDateTimeInputToIso(displayedStart, now) ?? savedExactStartIso;
  if (exactStartIso && Date.parse(exactStartIso) > now.getTime() && planWindowContainsStart(option, exactStartIso)) {
    return { timeWindow: option.id, exactStartIso };
  }
  const input = exactStartIso && londonDateTimeInputFromIso(exactStartIso);
  const nextStart = input && londonDateTimeInputToIso(`${input.slice(0, 10)}T${option.start}`, now);
  return { timeWindow: option.id, exactStartIso: nextStart || nextLondonOccurrenceIso(option.id, now) };
}

// The form owns several independent draft and route transitions; keep this
// warning visible in reviews without turning its state machine into wrappers.
// eslint-disable-next-line complexity
function PlanComposerForm({
  recoveredDraft,
  recoveredRouteDraft,
  recoveredIntake,
  recoveredPreviewToCopy,
  recoveredPreviewReference,
  recoveredIntent,
  hasDurableIntakeDraft,
  requestAmbiguous,
  preserveStoredDrafts,
  protectStoredDrafts,
  provisionalRequest,
  acceptedOwner,
  handoff: hydratedHandoff,
  canPersist,
  readOnly,
  allowUrlPrefill,
  starter,
  areaTimeFits,
  areaPricedCounts,
  earlyChoice,
  more,
  planCleared,
}: {
  recoveredDraft: ReturnType<typeof parsePlanDraft>;
  recoveredRouteDraft: StoredRouteDraft | null;
  recoveredIntake: PlanIntakeDraft;
  recoveredPreviewToCopy: ComposerPreviewCopy | null;
  recoveredPreviewReference: NonNullable<StoredPlanDraft["routeReference"]> | null;
  recoveredIntent: ReturnType<typeof resolveRequestedPlanIntent>;
  hasDurableIntakeDraft: boolean;
  requestAmbiguous: boolean;
  preserveStoredDrafts: boolean;
  protectStoredDrafts: boolean;
  provisionalRequest: boolean;
  acceptedOwner: ComposerRequestOwner | null;
  handoff: ComposerHydration | null;
  canPersist: boolean;
  readOnly: boolean;
  allowUrlPrefill: boolean;
  starter: PlanEntryStarter | null;
  areaTimeFits: PlanAreaTimeFits | null;
  areaPricedCounts?: PlanAreaPricedCounts;
  earlyChoice: boolean;
  more: ReactNode;
  planCleared: boolean;
}) {
  const router = useRouter();
  const formLifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    formLifetime.current = lifetime;
    return () => lifetime.abort();
  }, []);
  const { user, session, identityResolved, providerAuthState } = useAuth();
  const viewerId = identityResolved ? user?.id ?? null : undefined;
  const lastOwner = useRef(user?.id ?? null);
  useLayoutEffect(() => {
    if (user?.id) lastOwner.current = user.id;
  }, [user?.id]);
  const recoveringOwner = !user && (providerAuthState === "unavailable" || providerAuthState === "signed-out") && !!lastOwner.current
    && deviceAccountOwner(safeLocalStorage()) === lastOwner.current;
  const accessToken = user?.id === session?.user.id ? session?.access_token : undefined;
  const viewerHandle = useViewerHandle();
  const { signedOut } = useViewerSession();
  const areaPickerNow = new Date();
  const areaGroups = nightAreaSelectorGroups(areaPickerNow);
  const readyAreas = areaGroups[0]?.areas ?? [];
  const areasInProgress = areaGroups[1]?.areas ?? [];
  const areaPickerSplits = nightAreaPickerSplits(areaGroups);
  // Releasing the accepted pub retires the whole handoff for this composer, so
  // every reader of it below - the panel, the seeded Stop 1's protection, the
  // anchored generation body and the draft the effects persist - stops holding
  // an acceptance in the same beat.
  const [acceptanceReleased, setAcceptanceReleased] = useState(false);
  const [eventResolved, setEventResolved] = useState(false);
  const [handPickedVenueId, setHandPickedVenueId] = useState(recoveredDraft?.handPickedVenueId ?? null);
  const [handPickedSource, setHandPickedSource] = useState<"tonight" | "map-search">(recoveredDraft?.handPickedSource ?? "tonight");
  const handoff = acceptanceReleased ? null : hydratedHandoff;
  const eventConflict = eventResolved ? undefined : handoff?.conflicts.find(
    (conflict) => conflict.code === "intent-preserved-existing" && conflict.setAside?.venueId,
  );
  const heldVenueId = handoff?.heldVenueId ?? null;
  const liveHeldVenueId = useRef(heldVenueId);
  useEffect(() => {
    liveHeldVenueId.current = heldVenueId;
  }, [heldVenueId]);
  const draftFields = initialComposerDraftFields(handoff, recoveredDraft);
  const [title, setTitle] = useState(draftFields.title);
  const creatorName = user && identityResolved && viewerHandle ? `@${viewerHandle}` : "";
  const pendingDraftSave = useRef(false);
  const replacingStoredDrafts = useRef(protectStoredDrafts);
  // What the reader changed since the last request, so its response cannot undo a newer choice.
  const routeNightLink = useRef<RouteNightLink>({
    edits: NO_NIGHT_EDITS, routeFits: Boolean(recoveredRouteDraft && (recoveredRouteDraft.approvalRanOut || !recoveredRouteDraft.routeStale)),
    words: recoveredIntent.conciergeQuery,
  });
  const requestOwner = useRef(acceptedOwner);
  const ownerAccountId = useRef(user?.id);
  useLayoutEffect(() => {
    if (!canPersist) return;
    if (requestOwner.current === null) requestOwner.current = acceptedOwner;
    if (ownerAccountId.current === user?.id) return;
    // Sign-in keeps anonymous inputs but clears their stored copies.
    const current = readComposerAcceptanceRecords();
    for (const scope of ["session", "local"] as const) {
      const expected = requestOwner.current?.[scope];
      if (!expected) continue;
      for (const key of Object.keys(expected)) {
        if (key !== PLANNING_INTENT_STORAGE_KEY && current[scope]?.[key] === null) expected[key] = null;
      }
    }
    ownerAccountId.current = user?.id;
  }, [acceptedOwner, canPersist, user?.id]);
  const generatedRelease = useRef<ComposerGeneratedRelease | null>(null);
  const requestEditTime = useRef<number | null>(null);
  const [initialStartTime] = useState(draftFields.startTime);
  const [startTime, setStartTime] = useState(initialStartTime);
  const recoveredRequestTitle = recoveredDraft?.title ?? draftFields.title;
  const recoveredRequestCreator = recoveredDraft?.creatorName ?? draftFields.creatorName;
  const recoveredRequestStart = recoveredDraft?.startTime ?? initialStartTime;
  const [urlPrefill] = useState(() => canPersist && allowUrlPrefill ? describeAskFromLocation() : NO_URL_PREFILL);
  const uneditedRoute = isUneditedRoute(recoveredRouteDraft, recoveredDraft);
  const [manualArrival] = useState(() => resolvePlanManualArrival({
    requested: urlPrefill.manualCrawl,
    planningIntent: planIntentForCity(readPlanningIntent({ cleanupInvalid: false }), typeof window === "undefined" ? null : explicitPlanCity(window.location.search)),
    recoveredDraft,
    recoveredRoute: recoveredRouteDraft && { stops: recoveredRouteDraft.stops, unedited: uneditedRoute },
    handoff,
  }));
  useLayoutEffect(() => {
    const owner = requestOwner.current, raw = owner?.session?.[PLANNING_INTENT_STORAGE_KEY], arrival = manualArrival.intent ?? manualArrival.rejectedIntent;
    if (owner && raw && arrival && JSON.stringify(parsePlanningIntent(raw)) === JSON.stringify(arrival)) owner.pendingMapIntent = raw;
  }, [manualArrival]);
  const manualMapArrival = manualArrival.active;
  const [initialStops] = useState<DraftStop[]>(() => initialPlanManualArrivalStops({ routeStops: recoveredRouteDraft?.stops ?? null, recoveredDraft, arrival: manualArrival }));
  const [stops, setStops] = useState(initialStops);
  const hidesRoute = recoveredRouteDraft?.stops.some((stop) => initialStops.every(({ venueId }) => venueId !== stop.venueId));
  useLayoutEffect(() => {
    if (hidesRoute && requestOwner.current) requestOwner.current.unseen = [...requestOwner.current.unseen ?? [], PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY];
  }, [hidesRoute]);
  const [venues, setVenues] = useState<PlanVenueOption[]>([]);
  const [zoneIndex, setZoneIndex] = useState<ZonePintIndex | null>(null);
  const [venueIndexRead, setVenueIndexRead] = useState(0);
  const [findWhenRead, setFindWhenRead] = useState(false);
  const [venueIndexStatus, setVenueIndexStatus] = useState<"reading" | "read" | "failed">("reading");
  const pathname = usePathname();
  const urlAsk = urlPrefill.ask;
  const recoveredStopCount = urlAsk
    ? matchPlanStopCount(urlAsk)
    : recoveredIntent.stopCount;
  // Within suggestions, a returning visitor with real,
  // unfinished wizard progress lands back on the wizard instead, so their
  // answers so far are not hidden behind the question they already passed.
  // ONLY the Pub Pal handoff overrides that: it is a fresh ask the drinker
  // just chose, and describe-first is the only surface that can show it. A
  // chip link (`occasion`, `describe`) does not, so those keep the rule.
  // A sole area may come from the remembered-area seed. Only a recorded
  // choice or legacy progress beyond that seed can reopen the wizard.
  const wizardProgress = recoveredIntake.skippedSteps.includes("area")
    || recoveredIntake.settledSteps.some((step) => step !== "area");
  const initialEntryMode: "describe" | "wizard" =
    (recoveredDraft?.entryMode === "wizard" || (hasDurableIntakeDraft && wizardProgress))
      && !recoveredIntake.completed && !urlPrefill.handoffAsk
      ? "wizard"
      : "describe";
  // A URL ask is never dropped in silence. Where describe-first cannot render
  // it - a held acceptance opens the full composer instead - it lands in that
  // surface's own field, and it WINS there: the drinker chose this ask just
  // now, where a recovered concierge line is whatever they left behind.
  const askNeedsConciergeField =
    Boolean(urlAsk)
    && !planComposerShowsDescribeFirst({
      heldVenueId,
      completed: recoveredIntake.completed,
      entryMode: initialEntryMode,
    });
  const [conciergeQuery, setConciergeQuery] = useState(
    (askNeedsConciergeField ? urlAsk ?? "" : "") || recoveredIntent.conciergeQuery,
  );
  const [planIntake, setPlanIntake] = useState(() =>
    initialComposerIntake(recoveredIntake, recoveredStopCount, urlAsk ? "text" : recoveredIntent.stopCountSource, startTime));
  const requestedStopCount = planIntake.answers.stopCount;
  const [draftSaveFailure, setDraftSaveFailure] = useState<ComposerDraftSaveFailure>(null);
  const [wizardChosen, setWizardChosen] = useState(recoveredDraft?.entryMode === "wizard");
  const [entryMode, setEntryMode] = useState<"describe" | "wizard">(initialEntryMode);
  const [ownCrawl, setOwnCrawl] = useState((manualMapArrival && recoveredDraft?.entryMode !== "wizard") || (recoveredDraft?.entryMode === "manual" && !urlAsk && !uneditedRoute));
  const [suggestionsOpened, setSuggestionsOpened] = useState(
    Boolean(handoff || recoveredDraft || recoveredRouteDraft || hasDurableIntakeDraft || urlAsk),
  );
  const [askDraftQuery, setAskDraftQuery] = useState(urlAsk ?? "");
  const showPlanEntry = !readOnly && !ownCrawl && !suggestionsOpened && !earlyChoice && !askDraftQuery && !conciergeQuery && !stops.length
    && !recoveredDraft && !recoveredRouteDraft && !hasDurableIntakeDraft && !handoff
    && !(canPersist && dryRoundFromSearch(window.location.search));
  // One door, one sheet: a blank start is the builder itself (issue #3913).
  // It becomes the reader's own crawl, and reads the pub list, on first use.
  const building = ownCrawl || showPlanEntry;
  const [night, setNight] = useState<PlanNightAnswers>(() => ownCrawl && !urlAsk ? {
    area: recoveredIntent.explicitNightContext?.nightArea ?? null,
    groupSize: planIntake.answers.groupSize,
    budgetLimitPence: planIntake.answers.budgetLimitPence,
    description: conciergeQuery,
  } : EMPTY_PLAN_NIGHT);
  const [pickingOwn, setPickingOwn] = useState(ownCrawl && (stops.length > 1 || Boolean(title.trim() && title !== DEFAULT_PLAN_COMPOSER_TITLE)));
  function startOwnCrawl() {
    if (!showPlanEntry || !canPersist) return;
    setTitle("");
    setOwnCrawl(true);
  }
  const askDraftConsumedRef = useRef(false);
  // The crawl an ask drafted, read from the same session draft. takePalDraft
  // owns when a generation spends it and when a failed one gives it back
  // (lib/palPlanHandoff.ts): Plan keeps those pubs instead of choosing its own.
  const palDraftRef = useRef<PalPlanDraft | null>(null);
  // An ask the address carries is applied ONCE. This effect re-runs whenever
  // the surface it has to write into can change - releasing a held acceptance
  // flips `heldVenueId` - and a second application would overwrite whatever
  // the drinker has typed since with the line the URL opened on.
  const appliedUrlAskRef = useRef<string | null>(null);
  // The planner's report line for the route it last built, with the stops it
  // was about, so the lock hands the plan card a line only for that route.
  const generatedReportRef = useRef<{ line: string; venueIds: string } | null>(null);
  // WHETHER THE GENERATOR HAS ANSWERED, which is the moment the page's one
  // painted primary becomes `Lock it in` and the concierge control above steps
  // back. It is NOT "a Stop names a pub": a held acceptance seeds Stop 1 and
  // has no route at all, and asking the stops made `Make a plan` disappear on
  // exactly the surface that still needs it.
  // A recovered route draft IS a route, so it seeds this true.
  const [routeSorted, setRouteSorted] = useState(!ownCrawl && Boolean(recoveredRouteDraft));
  const routeSaveRevoked = useRef(Boolean(urlAsk));
  const routeDraftFields = initialComposerRouteDraft(recoveredRouteDraft, manualMapArrival ? stops : null);
  const [nightContext, setNightContext] = useState<NightContext | null>(routeDraftFields.nightContext);
  const recoveredExplicitNightContext = recoveredIntent.explicitNightContext;
  const [explicitNightContext, setExplicitNightContext] = useState<Partial<NightContext> | undefined>(() => {
    if (urlAsk) return {};
    const drink = manualArrival.intent?.drinkCategory;
    if (!drink || recoveredDraft || recoveredRouteDraft || hasDurableIntakeDraft) return recoveredExplicitNightContext;
    const zeroProof = drink === "alcohol-free";
    return { drinkCategory: zeroProof ? null : drink, zeroProof };
  });
  const destinationIntent = usePlanDestinationPrefill({ canPersist, planIntake, setPlanIntake, setExplicitNightContext });
  const recoveredStopsNeedRefresh = !recoveredRouteDraft && Boolean(recoveredDraft?.stops.length)
    && (!provisionalRequest || !heldVenueId || recoveredDraft?.routeReference === null);
  const [routeStale, setRouteStale] = useState(!ownCrawl && (routeDraftFields.routeStale || recoveredStopsNeedRefresh));
  // A route that came back stale, or that Lock found unchecked, says so until fresh. Any other stale is an edit.
  const [staleUnchecked, setStaleUnchecked] = useState(routeStale);
  if (staleUnchecked && !routeStale) setStaleUnchecked(false);

  const [groundingProof, setGroundingProof] = useState(routeDraftFields.groundingProof);
  const [createOperationKey, setCreateOperationKey] = useState(routeDraftFields.createOperationKey);
  const [routeStatus, setRouteStatus] = useState(ownCrawl ? "" : routeDraftFields.routeStatus);
  const adoptFreshAsk = useCallback((query: string) => {
    pendingDraftSave.current = true;
    noteNightEdit(routeNightLink);
    routeSaveRevoked.current = true;
    setRouteStale(routeSorted);
    setGroundingProof(null);
    setCreateOperationKey(null);
    setRouteStatus("Your new description needs a fresh route before you lock it in.");
    setOwnCrawl(false);
    setAskDraftQuery(query);
    setConciergeQuery(query);
    setExplicitNightContext({});
    setPlanIntake((current) => {
      const draft = createPlanIntakeDraft();
      return applyPlanStopCount(
        current.completed ? skipRemainingPlanIntake(draft) : draft,
        null,
        matchPlanStopCount(query),
        matchPlanStopCount(query) === undefined ? undefined : "text",
      ).draft;
    });
  }, [routeSorted]);
  useLayoutEffect(() => {
    if (!canPersist || !allowUrlPrefill) return;
    const fresh = describeAskFromLocation();
    if (!fresh.ask) return;
    if (appliedUrlAskRef.current === fresh.ask) return;
    const ask = fresh.ask;
    appliedUrlAskRef.current = ask;
    routeSaveRevoked.current = true;
    const opensDescribeFirstForHandoff =
      Boolean(fresh.handoffAsk) && hasDurableIntakeDraft && !recoveredIntake.completed;
    // Deferred out of the effect body (react-hooks/set-state-in-effect). The
    // draft restore below is scheduled from a PASSIVE effect, so its microtask
    // is queued after this one and the URL ask still lands first.
    void Promise.resolve().then(() => {
      adoptFreshAsk(ask);
      if (opensDescribeFirstForHandoff) {
        setWizardChosen(false);
        setEntryMode("describe");
      }
    });
  }, [canPersist, allowUrlPrefill, pathname, heldVenueId, recoveredIntake.completed, hasDurableIntakeDraft, adoptFreshAsk]);
  const routeRecovered = Boolean(recoveredRouteDraft?.stops.length || recoveredDraft?.stops.length);
  useEffect(() => {
    // The URL ask is already in state; this effect exists to SPEND the draft,
    // which is a storage write and waits for its request to be selected.
    if (!canPersist || !allowUrlPrefill) return;
    const ownedAsk = readTabOwnedAskPlanDraft(safeSessionStorage(), viewerId);
    if (askDraftConsumedRef.current || ownedAsk.held) return;
    askDraftConsumedRef.current = true;
    try {
      const raw = ownedAsk.raw;
      // The address is re-read HERE rather than closed over: this effect is
      // scheduled by the mount render, which on a client-side navigation
      // still saw the previous route, so a captured ask would read as none
      // and hand the field back to the draft the URL just beat.
      const askOnScreen = (allowUrlPrefill ? describeAskFromLocation().ask : null) ?? appliedUrlAskRef.current;
      // The Pal's "Open in Plan" puts its ask in the address; Ask the map
      // leaves it to prefill the field. Either way the drafted pubs ride
      // with that ask, and only with it.
      const query = askOnScreen ?? waitingDraftWords(raw, explicitPlanCity(window.location.search), routeRecovered);
      if (!query) return;
      // The session copy is read once and REMOVED whichever prefill wins: a
      // URL that carries its own describe used to leave the draft behind for
      // the next /plan visit to open on somebody's earlier ask.
      if (raw) safeSessionStorage()?.removeItem(ASK_PLAN_DRAFT_STORAGE_KEY);
      palDraftRef.current = palPlanDraftFor(raw, query);
      if (askOnScreen) return;
      routeSaveRevoked.current = true;
      void Promise.resolve().then(() => {
        adoptFreshAsk(query);
        if (hasDurableIntakeDraft && !recoveredIntake.completed) {
          setWizardChosen(false);
          setEntryMode("describe");
        }
      });
    } catch {
      /* private mode or bad JSON */
    }
  }, [canPersist, allowUrlPrefill, hasDurableIntakeDraft, recoveredIntake.completed, adoptFreshAsk, viewerId, routeRecovered]);
  const palHandoffAutoGenerateStartedRef = useRef(false);
  const timedPal = useRef<{ query: string; title: string | null } | null>(null);
  // D3: a generated route must be SEEN. The reveal is requested by the
  // generation success path and runs in an effect, because on a describe-first
  // chip tap the route status element only mounts with the same commit that
  // carries the new stops.
  const [routeRevealTick, setRouteRevealTick] = useState(0);
  // The route as it arrived, by its pubs in order: the strip draws it once.
  const [routeDrawKey, setRouteDrawKey] = useState<string | null>(null);
  const [tuneOpen, setTuneOpen] = useState(false);
  const revealedTick = useRef(0);
  useEffect(() => {
    if (routeRevealTick === revealedTick.current) return;
    // The sheet was how this route was asked for; the route is the answer.
    if (tuneOpen) {
      void Promise.resolve().then(() => setTuneOpen(false));
      return;
    }
    revealedTick.current = routeRevealTick;
    // The closing sheet's focus trap lifts inert and hands focus back to Tune
    // details in a microtask queued by its cleanup, which ran before this
    // effect. Queued after it, the reveal is the focus that stays.
    queueMicrotask(() => revealPlanRouteStatus());
  }, [routeRevealTick, tuneOpen]);

  const [conciergeNote, setConciergeNote] = useState("");
  const [generationFailed, setGenerationFailed] = useState(false);
  const [areaMismatch, setAreaMismatch] = useState<{ message: string; query: string } | null>(null);
  const intakeContext = planIntakeNightContextPatch(planIntake);
  const editableBase = nightContext ?? ((hasDurableIntakeDraft && Object.keys(intakeContext).some((key) => key !== "stopCount")) || explicitNightContext !== undefined || areaMismatch ? {
    ...inferNightContext(areaMismatch?.query ?? conciergeQuery).context,
    ...intakeContext,
    stopCount: normalizePlanStopCount(requestedStopCount),
  } : null);
  const editableContext = editableBase ? { ...editableBase, ...explicitNightContext, ...(areaMismatch ? { nightArea: null } : {}) } : null;
  const selectedDrink = editableContext?.zeroProof && editableContext.drinkCategory !== "soft-drink"
    ? "zero-proof" : editableContext?.drinkCategory ?? "any";
  const [routeRevision, setRouteRevision] = useState<RouteRevision | null>(routeDraftFields.routeRevision);
  const [routeNight, setRouteNight] = useState<RouteNight | null>(routeDraftFields.routeNight);
  const requestContext = {
    nightArea: askDraftQuery ? undefined : nightContext?.nightArea,
    ...explicitNightContext,
    // A reader's own area choice owns the focus. Otherwise the route on screen keeps the place it was planned for.
    areaFocus: explicitNightContext && "areaFocus" in explicitNightContext
      ? explicitNightContext.areaFocus ?? null
      : askDraftQuery ? null : nightContext?.areaFocus ?? routeNight?.areaFocus ?? null,
  };
  const sentCreateOperation = useRef<StoredMutationKey | null>(null);
  const [planAnchor, setPlanAnchor] = useState(routeDraftFields.planAnchor);
  const [successfulGeneration, setSuccessfulGeneration] = useState(0);
  useLayoutEffect(() => {
    if (successfulGeneration > 0) routeSaveRevoked.current = false;
  }, [successfulGeneration]);
  const routeCopy = useRef({
    identity: JSON.stringify({ stops: recoveredRouteDraft?.stops, planAnchor: recoveredRouteDraft?.planAnchor, nightContext: recoveredRouteDraft?.nightContext }),
    content: composerRouteContent(recoveredRouteDraft),
    savedAt: recoveredRouteDraft?.savedAt,
    generation: 0,
    pending: true,
  });
  // One action owns the composer at a time: a route being made, or a Lock.
  // The ref answers synchronously, so a second tap in the same frame is
  // refused before it can start anything.
  const [activity, setActivity] = useState<"idle" | "generating" | "locking">("idle");
  const activityRef = useRef(activity);
  const sorting = activity === "generating";
  const submitting = activity === "locking";
  const beginActivity = (next: "generating" | "locking"): boolean => {
    if (activityRef.current !== "idle") return false;
    activityRef.current = next;
    setActivity(next);
    return true;
  };
  const endActivity = () => {
    activityRef.current = "idle";
    setActivity("idle");
  };
  // Walk minutes the browser measured between stops, merged over the route's
  // life so a reorder re-times a leg the generator never walked.
  const [measured, setMeasured] = useState<MeasuredLegMinutes>(() => new Map());
  const onMeasuredLegs = useCallback((venueIds: readonly string[], legs: readonly WalkLegDistance[]) => {
    setMeasured((current) => new Map([...current, ...measuredLegMinutes(venueIds, legs)]));
  }, []);
  const [error, setError] = useState("");
  const { requireAccount, dialog: signInDialog } = usePlanActionSignIn("save", setError, recoveringOwner);
  const [routeCheckNoticeText, setRouteCheckNoticeText] = useState(
    recoveredRouteDraft?.stops.length || recoveredDraft?.stops.length
      ? "Opening and travel checks are unavailable for this restored draft." : "",
  );
  // Culture Crawl opener for the CURRENT generated route only. It is never
  // saved with the plan: it is a thing to see beside the route, not a Stop.
  const [cultureOpener, setCultureOpener] = useState<CultureOpenerDTO | null>(null);
  // A dry round's listed alcohol-free price and pint, by pub (lib/dryRound.ts).
  // Null when the last route was not a dry round.
  const [dryRoundPrices, setDryRoundPrices] = useState<ReadonlyMap<string, DryRoundStopPrices> | null>(null);
  const usualLot = useSyncExternalStore(subscribeLastCrew, readLastCrew, () => null);

  const completeStops = useMemo(
    () => stops.filter((stop) => stop.venueName.trim() && stop.venueId.trim()),
    [stops],
  );
  const [selectedCityId, setSelectedCityId] = useState<CityId | null>(null);
  const choosePlanCity = (city: CityId | null) => { pickPlanCity(city); setSelectedCityId(city); };
  const destinationArea = destinationIntent?.kind === "area" && !recoveredDraft && !recoveredRouteDraft && !hasDurableIntakeDraft ? destinationIntent.slug : null;
  const destinationCity = canPersist ? explicitPlanCity(window.location.search) : null;
  const acceptedCityId = planBuilderCity({ selected: selectedCityId, destination: manualArrival.notice ? null : destinationCity, manual: manualArrival.cityId, handoff: manualArrival.notice ? null : hydratedHandoff?.acceptedAnchor?.cityId, draft: planDraftCityId(recoveredDraft) });
  const builderArea = matchingPlanArea(destinationArea, acceptedCityId);
  const persistedCityId = selectedCityId || destinationCity || manualMapArrival || recoveredDraft?.cityId || builderArea || ownCrawl ? acceptedCityId : undefined;
  const hasDrink = Boolean(explicitNightContext?.drinkCategory || explicitNightContext?.zeroProof);
  const described = useMemo(() => hasDrink && night.description.trim() ? inferNightContext(night.description).context : null, [hasDrink, night.description]);
  const newOrder = described?.drinkCategory || described?.drinkServing || described?.zeroProof ? described : null;
  const planContext = nightContext ?? (ownCrawl && hasDrink ? newOrder ?? editableContext : null);
  const allowPintPrices = !planContext || planUsesPintPrices(planContext);
  const drinkLabel = allowPintPrices ? null : planDrinkName(planContext);
  const displayZoneIndex = allowPintPrices ? zoneIndex : null;
  const { priceStops, publicPriceAbsent, venueById } = usePlanPriceAbsence(stops, venues, displayZoneIndex, routeRevealTick);
  const conciergeIntake = useMemo(
    () => syncPlanIntakeAreaFromQuery(planIntake, conciergeQuery, acceptedCityId),
    [acceptedCityId, conciergeQuery, planIntake],
  );
  const intakeContextPatch = useMemo(
    () => planIntakeNightContextPatch(conciergeIntake),
    [conciergeIntake],
  );
  const unsupportedIntakePatch = unsupportedPatchForCurrentGenerator(conciergeIntake, intakeContextPatch);
  const queryUnsupportedPatch = useMemo(() => {
    const queryArea = nightAreaFromPlanQuery(conciergeQuery, acceptedCityId);
    return queryArea.kind === "unsupported-patch"
      ? resolveNightPatch(queryArea.patchId)
      : null;
  }, [acceptedCityId, conciergeQuery]);
  const activeUnsupportedPatch = unsupportedIntakePatch ?? queryUnsupportedPatch;
  const canSortWithCurrentGenerator = canSortPlan(
    conciergeQuery,
    intakeContextPatch,
    nightContext,
    activeUnsupportedPatch,
  );
  const conciergeStatus = conciergeStatusText(sorting, activeUnsupportedPatch, conciergeNote);
  const composerVisible =
    ownCrawl
    || planIntake.completed
    || stops.length > 0
    || Boolean(heldVenueId);
  // The route comes before the request controls in result mode. "Tune details"
  // holds the description, context and templates. The start-time field
  // stays below the cards for locking the plan.
  const resultMode = !ownCrawl && composerVisible && routeSorted && stops.length > 0;
  // An unresolved Stop 1 carries an empty name on purpose, and an empty string
  // is not nullish, so it must be dropped here or the summary prints a blank
  // row instead of falling through to the neutral label.
  const acceptedVenueName = heldVenueId
    ? venues.find((venue) => venue.id === heldVenueId)?.name.trim()
      || stops.find((stop) => stop.venueId === heldVenueId)?.venueName.trim()
      || null
    : null;
  const completeStopIds = completeStops.map((stop) => stop.venueId);
  const matchingAnchorOnlyPlan = isMatchingAnchorOnlyPlan({
    groundingProof,
    completeStopCount: completeStops.length,
    singleStopVenueId: completeStops[0]?.venueId,
    planAnchor,
  });
  const startTimeIsValid = Boolean(
    resolveFutureLondonStartIso(
      startTime,
      planIntake.answers.exactStartIso,
      new Date(),
    ),
  );
  const effectiveTitle = ownCrawl && !title.trim() && completeStops[0]?.venueName.trim()
    ? `${completeStops[0].venueName.trim().slice(0, 74).trimEnd()} crawl`
    : title;
  const lockValidation = planLockValidationError({
    title: effectiveTitle,
    creatorName: recoveringOwner || signedOut || (user && identityResolved && !viewerHandle) ? "owner" : creatorName,
    startTime,
    completeStopCount: completeStops.length,
    visibleStopCount: stops.length,
    groundingProof,
    singleStopVenueId: completeStops.length === 1 ? completeStops[0]?.venueId : null,
    planAnchor,
  });
  const distinctStops = new Set(completeStopIds).size === completeStopIds.length;
  const stopCountError = !ownCrawl && nightContext && !matchingAnchorOnlyPlan
    ? planStopCountLockError(nightContext.stopCount, completeStops.length)
    : null;
  const canLockPlan =
    composerVisible &&
    !submitting &&
    !sorting &&
    (ownCrawl || !routeStale) &&
    lockValidation === null &&
    startTimeIsValid &&
    distinctStops &&
    stopCountError === null;

  const lockHint = planLockHint({
    validation: lockValidation,
    busy: submitting || sorting,
    distinctStops,
    stopCountError,
    routeStale: !ownCrawl && routeStale,
    startTimeIsValid,
  });
  // A button that is only waiting on the form stays tappable: the tap runs
  // submit(), which names what is missing and moves focus to it. Only a request
  // in flight really disables it.
  const lockBusy = submitting || sorting;
  const nightForm = building && !pickingOwn && stops.length <= 1 && planCityHasAreas(acceptedCityId);
  const venueIndexVisible = composerVisible || Boolean(building && builderArea);
  useEffect(() => {
    if (!venueIndexVisible) return;
    let active = true;
    fetch(planComposerVenueIndexPath(acceptedCityId))
      .then((response) => {
        if (!response.ok) throw new Error(`Venue index read failed with ${response.status}`);
        return response.json();
      })
      .then((rows: unknown) => {
        if (!active) return;
        const nextVenues = planVenueOptions(rows);
        setVenues(nextVenues);
        setZoneIndex(zonePintIndexFromSlimPayload(rows, new Date().toISOString()));
        setVenueIndexStatus("read");
        const allowedVenueId = liveHeldVenueId.current;
        setStops((current) => {
          let changed = false;
          const next = current.map((stop) => {
            if (stop.venueName !== UNRESOLVED_ACCEPTED_VENUE_NAME) return stop;
            if (!manualMapArrival && stop.venueId !== allowedVenueId) return stop;
            const match = nextVenues.find((venue) => venue.id === stop.venueId);
            if (!match) return stop;
            changed = true;
            return { ...stop, venueName: match.name };
          });
          if (changed && manualMapArrival) pendingDraftSave.current = true;
          return changed ? next : current;
        });
      })
      .catch(() => {
        if (active) setVenueIndexStatus("failed");
      });
    return () => { active = false; };
  }, [venueIndexVisible, acceptedCityId, hydratedHandoff, manualMapArrival, venueIndexRead]);

  useEffect(() => {
    if (recoveredDraft) trackEvent("draft_recovered", { kind: "plan", surface: "plan" });
  }, [recoveredDraft]);

  const intakeChanged = !samePlanIntake(planIntake,
    applyPlanStopCount(recoveredIntake, null, recoveredIntent.stopCount, recoveredIntent.stopCountSource).draft);
  const explicitContextChanged = JSON.stringify(cleanNightContextPatch(explicitNightContext))
    !== JSON.stringify(cleanNightContextPatch(recoveredExplicitNightContext));
  const hasRequestWork = intakeChanged || explicitContextChanged;
  const provisionalStop = provisionalRequest && !routeSorted && stops.length === 1 && Boolean(stops[0]?.venueId);

  useEffect(() => {
    if (!canPersist || (replacingStoredDrafts.current && !pendingDraftSave.current) || (routeSaveRevoked.current && routeSorted && !routeStale)) return;
    function showSaveFailure(failure: ComposerDraftSaveFailure) {
      let cancelled = false;
      void Promise.resolve().then(() => {
        if (!cancelled) setDraftSaveFailure(failure);
      });
      return () => { cancelled = true; };
    }
    const actualMutation = pendingDraftSave.current;
    pendingDraftSave.current = false;
    const release = generatedRelease.current;
    generatedRelease.current = null;
    const acceptedAnchor = handoff?.acceptedAnchor;
    const persistedAcceptedAnchor = acceptedAnchorForPlanDraft(acceptedAnchor, stops[0]?.venueId);
    const owner = requestOwner.current;
    const session = composerAcceptanceStorage(safeSessionStorage(), owner, "session");
    const previousSession = readPlanDraftEnvelope(session);
    const acceptedIntentTime = pendingComposerAcceptanceTime(handoff, persistedAcceptedAnchor, previousSession);
    const mapArrivalAlreadySaved = Boolean(manualArrival.intent
      && recoveredDraft?.stops.some((stop) => stop.venueId === manualArrival.acceptedVenueId));
    const mapArrivalNeedsSaving = Boolean(manualArrival.intent
      && stops.some((stop) => stop.venueId === manualArrival.acceptedVenueId)
      && !mapArrivalAlreadySaved);
    if (!actualMutation && !mapArrivalAlreadySaved && !mapArrivalNeedsSaving && !canSaveRecoveredComposerDraft(
      stops, preserveStoredDrafts, recoveredRouteDraft, acceptedIntentTime, recoveredPreviewReference,
    )) return;
    if (!ownsAcceptance(owner)) return showSaveFailure("request");
    const savedAt = Date.now();
    const keepsHiddenIntake = keepsProvisionalComposerIntake({
      provisionalRequest, routeSorted, hasRequestWork, conciergeQuery, recoveredQuery: recoveredIntent.conciergeQuery,
      startTime, recoveredRequestStart, wizardChosen, recoveredDraft,
    });
    const previousIntake = replacingStoredDrafts.current ? null : readComposerIntakeForSave();
    const sameIntake = previousIntake && samePlanIntake(planIntake, previousIntake.draft);
    const routeDraft = {
      stops,
      nightContext,
      explicitNightContext,
      routeNight,
      routeRevision,
      routeStale: composerRouteStaleForSave({ routeStale, ownCrawl, recoveredRouteDraft, groundingProof, createOperationKey }),
      groundingProof,
      createOperationKey,
      planAnchor,
    };
    const retainedPreview = retainedComposerPreviewForSave(routeDraft, {
      reference: recoveredPreviewReference, routeSorted, routeSaveRevoked: routeSaveRevoked.current,
      successfulGeneration, hasRequestWork, conciergeQuery, recoveredQuery: recoveredIntent.conciergeQuery,
      startTime, recoveredStartTime: recoveredRequestStart, wizardChosen, recoveredDraft, recoveredRouteDraft,
      sameIntake, previousIntake,
    });
    if (retainedPreview && !retainedPreview.routeReference) return showSaveFailure("request");
    const savedRoute = retainedPreview ?? saveComposerRouteCopy(routeDraft, routeCopy, {
      savedAt, successfulGeneration, actualMutation, replacing: replacingStoredDrafts.current, preserveStoredDrafts: protectStoredDrafts ? false : preserveStoredDrafts, recoveredRouteDraft, recoveredPreviewToCopy, owner,
    });
    const { routeChanged, hasRouteDetails, routeSaved, previewSaved, routeReference } = savedRoute;
    if (replacingStoredDrafts.current && hasRouteDetails && !routeSaved) return showSaveFailure("route");
    if (!ownsAcceptance(owner)) return showSaveFailure(hasRouteDetails && !routeSaved ? "route" : "request");
    if (!actualMutation && !mapArrivalAlreadySaved && !mapArrivalNeedsSaving
      && !canSaveRecoveredComposerRequest(requestAmbiguous, routeCopy.current.savedAt, acceptedIntentTime)) return;
    const keepRevocation = (provisionalStop && acceptanceReleased) || preserveComposerRouteRevocation(routeSorted, recoveredDraft, previousIntake);
    const sessionDraft = composerSessionDraftForSave({
      title,
      creatorName: previousSession?.draft.creatorName ?? "",
      ...(persistedCityId ? { cityId: persistedCityId } : {}),
      startTime,
      conciergeQuery,
      stops,
      requestIntake: planIntake,
      explicitNightContext,
      requestedStopCountSource: planIntake.answers.stopCountSource,
      ...composerEntryMode(ownCrawl, wizardChosen),
      ...(handPickedVenueId ? { handPickedVenueId, ...(handPickedSource === "map-search" ? { handPickedSource } : {}) } : {}),
    }, {
      provisionalStop, retainedPreview, routeStale, routeSaveRevoked: routeSaveRevoked.current,
      keepRevocation, routeReference, requestedStopCount, persistedAcceptedAnchor,
    });
    const sameRequest = samePlanRequest(sessionDraft, previousSession?.draft);
    const recoveredRequest = recoveredComposerRequest({
      title: recoveredRequestTitle,
      creatorName: recoveredRequestCreator,
      startTime: recoveredRequestStart,
      recoveredIntent,
      recoveredDraft,
      explicitNightContext: recoveredExplicitNightContext,
    });
    if (composerRequestMutated({
      actualMutation, routeChanged, hasRequestWork, recoveredDraft, sessionDraft, recoveredRequest, previousIntake, previousSession, recoveredIntake, sameIntake,
    })) requestEditTime.current = savedAt;
    const requestChanged = requestEditTime.current !== null;
    const sessionSavedAt = planRequestSaveTime(requestEditTime.current, savedAt, {
      routeSavedAt: routeCopy.current.savedAt, sameRequest, previousSession, sameIntake, previousIntake, acceptedIntentTime,
    });
    if (!ownsAcceptance(owner)) return showSaveFailure("request");
    const writtenSession = writePlanDraftEnvelope(sessionDraft,
      persistedAcceptedAnchor ? "planning-intent" : "manual", session, sessionSavedAt,
      { requireV1: retainedPreview !== null });
    noteTypedPlan(sessionDraft, writtenSession.v1 || writtenSession.v2);
    if (!ownsAcceptance(owner)) return showSaveFailure("request");
    if (replacingStoredDrafts.current) {
      if (!writtenSession.v1 || !writtenSession.v2 || !replaceConflictingComposerRecords(owner, routeSaved)) return showSaveFailure("request");
      replacingStoredDrafts.current = false;
    }
    if (manualArrival.intent && sessionDraft.stops.some((stop) => stop.venueId === manualArrival.acceptedVenueId)
      && (writtenSession.v1 || writtenSession.v2)) {
      if (consumePlanManualArrivalIntent(manualArrival.intent, session)) trackEvent("plan_pub_added");
    }
    const releaseReference = releasedComposerRouteReference(release, previousSession, writtenSession, {
      routeChanged, routeSaved, savedAt: routeCopy.current.savedAt,
    });
    const intakeRequest = releaseReference ? { ...sessionDraft, routeReference: releaseReference } : sessionDraft;
    const writtenIntake = !keepsHiddenIntake && persistComposerIntake(planIntake, sessionSavedAt, intakeRequest, actualMutation, {
      retainedPreview, hasDurableIntakeDraft, hasRequestWork, previousIntake, requestedStopCount, owner,
    });
    const { sessionWrite, intakeSaved, certificate } = composerRequestSaveStatus({
      draft: sessionDraft, intakeDraft: planIntake, writtenSession, writtenIntake, savedAt: sessionSavedAt,
      routeDraft: { ...routeDraft, savedAt: routeCopy.current.savedAt }, routeSorted, actualMutation, requestChanged,
      retainsPreview: retainedPreview !== null,
    });
    const hasStops = stops.some((stop) => stop.venueId || stop.venueName);
    return showSaveFailure(composerDraftSaveFailure({
      hasRequestWork, sessionWrite, intakeSaved, hasStops,
      routeSaved,
      previewSaved, hasRouteDetails, certificate,
    }));
  }, [acceptanceReleased, acceptedCityId, canPersist, protectStoredDrafts, conciergeQuery, createOperationKey, creatorName, explicitNightContext, groundingProof, handPickedSource, handPickedVenueId, handoff, hasDurableIntakeDraft, hasRequestWork, heldVenueId, manualArrival.acceptedVenueId, manualArrival.intent, manualMapArrival, nightContext, ownCrawl, planAnchor, planIntake, preserveStoredDrafts, provisionalRequest, provisionalStop, recoveredDraft, recoveredExplicitNightContext, recoveredIntake, recoveredIntent, recoveredPreviewReference, recoveredPreviewToCopy, recoveredRequestCreator, recoveredRequestStart, recoveredRequestTitle, recoveredRouteDraft, requestAmbiguous, requestedStopCount, routeNight, routeRevision, routeSorted, routeStale, persistedCityId, startTime, stops, successfulGeneration, title, wizardChosen]);

  useEffect(() => {
    if (ownCrawl || showPlanEntry || hasDurableIntakeDraft || destinationIntent) return;
    let cancelled = false;
    function seedArea(patchId: string | null): void {
      const seed = resolvePlanIntakeAreaSeed(patchId, readRememberedArea());
      if (!seed) return;
      setPlanIntake((current) => {
        if (cancelled || !canSeedPlanIntakeArea(current)) return current;
        // A seed answers the area alone. A pub-stop count the reader already
        // chose on this blank draft is theirs, so it rides into the seeded one.
        const seeded = createPlanIntakeDraft(seed);
        return current.answers.stopCount === undefined
          ? seeded
          : applyPlanStopCount(seeded, null, current.answers.stopCount, current.answers.stopCountSource).draft;
      });
    }
    function seedRememberedSoon(): void {
      queueMicrotask(() => {
        if (!cancelled) seedArea(null);
      });
    }
    // L11: an accepted night-patch area answers the area step up front, so the
    // composer never re-asks a geography the person already accepted.
    if (hydratedHandoff?.area?.kind === "night-patch") {
      seedArea(hydratedHandoff.area.id);
      return () => { cancelled = true; };
    }
    if (!composerGeolocationMaySeedIntake({
      showsDescribeFirst: planComposerShowsDescribeFirst({
        heldVenueId,
        completed: planIntake.completed,
        entryMode,
      }),
      hasQueryText: Boolean(conciergeQuery.trim() || askDraftQuery.trim()),
    })) {
      return () => { cancelled = true; };
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      seedRememberedSoon();
      return () => { cancelled = true; };
    }
    requestCurrentPosition(
      ({ coords }) => {
        if (cancelled) return;
        const patch = nearestNightPatch(coords.latitude, coords.longitude);
        seedArea(patch?.id ?? null);
      },
      () => seedRememberedSoon(),
      { enableHighAccuracy: false, maximumAge: 5 * 60 * 1000, timeout: 10_000 },
    );
    return () => { cancelled = true; };
  }, [
    destinationIntent, hasDurableIntakeDraft, ownCrawl,
    showPlanEntry,
    hydratedHandoff,
    heldVenueId,
    planIntake.completed,
    entryMode,
    conciergeQuery,
    askDraftQuery,
  ]);

  function updatePlanIntake(next: PlanIntakeDraft, editedStep?: PlanIntakeStep) {
    if (!samePlanIntake(next, planIntake)) pendingDraftSave.current = true;
    const areaChanged = editedStep === "area" || next.answers.area !== planIntake.answers.area;
    if (areaChanged) {
      pendingDraftSave.current = true;
      const nightArea = next.answers.area ? nightAreaForPlanIntakePatch(next.answers.area) : null;
      noteNightEdit(routeNightLink, { nightArea, areaFocus: focusForArea(nightArea, next.answers.area) });
      if (editedStep === "area") choosePlanCity(planIntakePatchCity(next.answers.area));
      setExplicitNightContext((current) => {
        const rest = { ...current };
        delete rest.areaFocus;
        return nightAreaHasFocus(nightArea)
          ? { ...rest, nightArea, areaFocus: focusForArea(nightArea, next.answers.area) }
          : { ...rest, nightArea };
      });
    }
    const reconciled = next.answers.stopCount === undefined
      ? { draft: next, context: nightContext }
      : applyPlanStopCount(next, nightContext, next.answers.stopCount, next.answers.stopCountSource);
    const answersChanged = areaChanged || JSON.stringify(planIntakeHandoff(planIntake))
      !== JSON.stringify(planIntakeHandoff(reconciled.draft));
    if (answersChanged) noteNightEdit(routeNightLink, { ...changedAnswers(planIntake, next), ...(reconciled.context ? { stopCount: reconciled.context.stopCount } : {}) });
    if (answersChanged && nightContext) {
      setRouteStale(true);
      setRouteStatus("Route needs refreshing after those planning details changed.");
    }
    const exactStartInput = next.answers.exactStartIso
      ? londonDateTimeInputFromIso(next.answers.exactStartIso)
      : null;
    if (exactStartInput) setStartTime(exactStartInput);
    // A step change through the wizard itself (including "Tune details"
    // reopening a settled step) always means the wizard is the active
    // surface, so the describe-first question never reappears mid-edit.
    if (!reconciled.draft.completed) setEntryMode("wizard");
    if (next.answers.stopCount !== undefined) {
      setExplicitNightContext((current) => ({ ...current, stopCount: next.answers.stopCount }));
      setNightContext(reconciled.context);
    }
    setPlanIntake(reconciled.draft);
  }

  /** Step by step from describe-first: the guide opens on the count the reader chose there. */
  function openGuide(stopCount?: PlanStopCount) {
    pendingDraftSave.current = true;
    setWizardChosen(true);
    setEntryMode("wizard");
    if (stopCount === undefined) return;
    const intent = resolvePlanStopCountIntent(conciergeQuery, planIntake.answers.stopCount, planIntake.answers.stopCountSource);
    updatePlanIntake(applyPlanStopCount(planIntake, null, stopCount, intent.stopCountSource).draft);
  }

  function adoptDescribePrefillQuery(value: string) {
    setConciergeQuery((current) => {
      const next = value.trim();
      if (!next) return current;
      if (appliedUrlAskRef.current === next) return next;
      if (!current.trim()) return next;
      return current;
    });
  }

  function submitFromEntry(
    query: string,
    stopCount: PlanStopCount | undefined = matchPlanStopCount(query),
    intakeBase: PlanIntakeDraft = planIntake,
    context?: Partial<NightContext>,
    firstPint?: string,
  ) {
    // Computed once and threaded through explicitly: setPlanIntake has not
    // re-rendered yet when sortWithConcierge runs below, so reading the
    // planIntake state variable here would still see the pre-skip draft and
    // send a body the server flags as PLAN_INTAKE_MALFORMED.
    const areaSynced = syncPlanIntakeAreaFromQuery(intakeBase, query, acceptedCityId);
    const intent = resolvePlanStopCountIntent(query, intakeBase.answers.stopCount, intakeBase.answers.stopCountSource);
    const skippedIntake = skipRemainingPlanIntake({
      ...areaSynced,
      answers: {
        ...areaSynced.answers,
        stopCount,
        stopCountSource: intent.stopCountSource,
      },
    });
    setConciergeQuery(query);
    setExplicitNightContext({ ...(context ?? explicitNightContext), stopCount });
    updatePlanIntake(skippedIntake);
    sortWithConcierge(query, skippedIntake, context, firstPint);
  }

  useEffect(() => {
    if (!canPersist || !allowUrlPrefill) return;
    if (palHandoffAutoGenerateStartedRef.current) return;
    // A client-side Pal Open in Plan still sees the previous route during the
    // mount render, so urlPrefill.handoffAsk can be empty. Re-read the live
    // address the same way the prefill layout effect does after the router
    // commits it; gating on the stale read skipped the deferred generate.
    const liveHandoff = describeAskFromLocation().handoffAsk ?? urlPrefill.handoffAsk;
    if (!shouldAutoGeneratePalHandoffPlan(liveHandoff)) return;
    palHandoffAutoGenerateStartedRef.current = true;
    // Defer until the URL ask prefill lands in describe-first or the concierge field.
    void Promise.resolve().then(() => {
      const handoffAsk = describeAskFromLocation().handoffAsk ?? liveHandoff;
      if (!handoffAsk?.trim()) return;
      const requestedStart = palPlanStartInput(handoffAsk);
      if (requestedStart) timedPal.current = { query: handoffAsk.trim(), title: null };
      const firstPint = recoveredDraft?.startTime && planLinkSent(handoffAsk) ? null : requestedStart;
      markPlanLink(handoffAsk, "sent");
      if (firstPint) setStartTime(firstPint);
      submitFromEntry(handoffAsk.trim(), undefined, skipRemainingPlanIntake(createPlanIntakeDraft()), {}, firstPint ?? undefined);
    });
    // submitFromEntry is intentionally excluded: it is recreated on render,
    // while this effect must run only when the URL handoff changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPersist, allowUrlPrefill, urlPrefill.handoffAsk]);

  function updatePlanStartTime(value: string) {
    if (value !== startTime) {
      pendingDraftSave.current = true;
      if (nightContext || activityRef.current === "generating") noteNightEdit(routeNightLink);
    }
    setStartTime(value);
    if (planIntake.answers.timeWindow) {
      const next = reconcilePlanStart(planIntake, value);
      updatePlanIntake(next);
      const option = PLAN_TIME_WINDOWS.find((candidate) => candidate.id === next.answers.timeWindow);
      if (next.answers.timeWindow !== planIntake.answers.timeWindow && londonDateTimeInputToIso(value, new Date())) {
        const daypart = option?.daypart ?? "daytime";
        noteNightEdit(routeNightLink, { daypart });
        setExplicitNightContext((current) => ({ ...current, daypart }));
        setNightContext((current) => current && { ...current, daypart });
      }
    }
    if (nightContext) {
      setRouteStale(true);
      if (ownCrawl && value !== startTime) {
        setGroundingProof(null);
        setCreateOperationKey(null);
      }
      setRouteStatus("Route needs refreshing after the exact start time changed.");
    }
  }

  function applyStopIdentityMutation(
    nextStops: DraftStop[],
    status: string,
    options: { reorder?: boolean; swapToAlternative?: boolean; settledStatus?: string; release?: boolean } = {},
  ): boolean {
    if (activityRef.current !== "idle") return false;
    const release = Boolean(options.release && heldVenueId);
    const mutation = composerRouteMutation({
      currentStops: stops,
      nextStops,
      heldVenueId: release ? null : heldVenueId,
      groundingProof,
      createOperationKey,
      planAnchor,
      routeStale,
      reorder: options.reorder,
      swapToAlternative: options.swapToAlternative,
    });
    if (!mutation.accepted) {
      setRouteStatus("The accepted pub stays as Stop 1. Refresh the route to change the other stops.");
      return false;
    }
    pendingDraftSave.current = true;
    const stopIdentitiesChanged = stops.length !== mutation.stops.length
      || stops.some((stop, index) => stop.venueId !== mutation.stops[index]?.venueId);
    if (stopIdentitiesChanged) {
      setRouteCheckNoticeText(mutation.stops.length ? "Opening and travel checks are unavailable for this draft." : "");
      // A valid route proof can survive a swap, but the earlier cost list cannot.
      setCultureOpener((current) => {
        if (!current?.costs) return current;
        return {
          ...current,
          costs: {
            ...current.costs,
            knownItems: [],
            knownSubtotalPence: null,
            unknownItems: current.costs.unknownItems.includes("drinks")
              ? current.costs.unknownItems
              : [...current.costs.unknownItems, "drinks"],
          },
        };
      });
    }
    setStops(mutation.stops);
    setGroundingProof(mutation.groundingProof);
    setCreateOperationKey(mutation.createOperationKey);
    setPlanAnchor(mutation.planAnchor);
    setRouteStale(mutation.routeStale);
    if (stopIdentitiesChanged && mutation.routeStale) noteNightEdit(routeNightLink);
    // Removing or adding a Stop IS a request for a shorter or longer night, so
    // the asked-for count follows the route the drinker now has. Without this
    // the count stayed at what was generated, Lock it in went quietly dead on
    // the mismatch, and the next Sort put the removed Stop straight back.
    const stopCount = mutation.stops.length;
    if (stops.length !== stopCount && isPlanStopCount(stopCount)) {
      const reconciled = applyPlanStopCount(planIntake, nightContext, stopCount, "route-edit");
      setExplicitNightContext((current) => ({ ...current, stopCount }));
      setPlanIntake(reconciled.draft);
      setNightContext(reconciled.context);
    }
    if (mutation.routeStale) setRouteStatus(status);
    else if (options.settledStatus) setRouteStatus(options.settledStatus);
    if (release) dropAcceptance();
    return true;
  }

  function dropAcceptance() {
    const session = canPersist ? safeSessionStorage() : null;
    const owner = requestOwner.current;
    const ownsRequest = ownsAcceptance(owner);
    const currentIntent = readPlanningIntent({ storage: session, cleanupInvalid: false });
    const ownsRoute = canPersist && routeSorted && stops[0]?.venueId === heldVenueId;
    pendingDraftSave.current = ownsRequest;
    if (owner && ownsRequest && ownsRoute && createOperationKey && groundingProof) {
      const plan = readPlanDraftEnvelope(session);
      const stored = readComposerRouteDraft().envelope;
      const provisionalSavedAt = plan?.draft.provisionalSavedAt;
      if (provisionalSavedAt && stored && stored.value.groundingProof === groundingProof && !stored.value.routeStale
        && Date.parse(stored.savedAt ?? "") > Date.parse(provisionalSavedAt)) {
        generatedRelease.current = { operationKey: createOperationKey, provisionalSavedAt };
      }
    }
    if (!replacingStoredDrafts.current && ownsAcceptance(owner)) releaseAcceptedPlanContext({
      intent: currentIntent ? composerAcceptanceStorage(session, owner, "session") : null,
      planDraft: composerAcceptanceStorage(session, owner, "session"),
      routeDraft: ownsRoute ? composerAcceptanceStorage(safeLocalStorage(), owner, "local") : null,
    });
    setPlanAnchor(null);
    setGroundingProof(null);
    if (owner && !routeSorted) setRouteStale(true);
    setAcceptanceReleased(true);
  }

  function isUnnamedHeldStop(stop: DraftStop, index: number): boolean {
    return venueIndexStatus !== "reading" && index === 0 && Boolean(heldVenueId) && stop.venueId === heldVenueId && !stop.venueName.trim();
  }

  function isLockedHeldStop(stop: DraftStop, index: number): boolean {
    return !manualMapArrival && index === 0 && Boolean(heldVenueId) && stop.venueId === heldVenueId && !isUnnamedHeldStop(stop, index);
  }

  function clearUnnamedHeldStop(key: number, index: number) {
    applyStopIdentityMutation(
      stops.map((stop) => stop.key === key ? { key, venueId: "", venueName: "", alternatives: [] } : stop),
      `Find a pub for stop ${index + 1}. Refresh the route before locking.`,
      { release: true },
    );
  }

  function releaseAcceptance() {
    if (activityRef.current !== "idle") return;
    focusPlanRouteStatus();
    const first = stops[0];
    if (first && isUnnamedHeldStop(first, 0)) {
      clearUnnamedHeldStop(first.key, 0);
      return;
    }
    // A route that still fits the night is the drinker's own again. Any other stale route needs a refresh.
    const freed = routeNightLink.current.routeFits;
    if (freed && canPersist && routeSorted && first?.venueId === heldVenueId && ownsAcceptance(requestOwner.current)) setRouteStale(false);
    dropAcceptance();
    setRouteStatus(releasedAcceptanceStatus({ venueName: acceptedVenueName }));
  }

  /** A pub chosen for a stop that had none: the stop becomes a card. */
  function pickVenue(key: number, venue: PlanVenueOption) {
    const selected = stops.find((stop) => stop.key === key);
    if (!selected) return;
    applyStopIdentityMutation(
      stops.map((stop) => stop.key === key ? pickedPlanStop(stop, venue) : stop),
      "Stop chosen. Refresh the route before locking.",
    );
  }

  function removeStop(key: number) {
    const index = stops.findIndex((stop) => stop.key === key);
    if (index < 0) return;
    const removed = applyStopIdentityMutation(
      stops.filter((stop) => stop.key !== key),
      `Stop ${index + 1} removed. Refresh the route before locking.`,
      { release: isUnnamedHeldStop(stops[index]!, index) },
    );
    if (removed) haptic("selection-released");
  }

  const pendingEvent = acceptedOwner?.session?.[PLANNING_INTENT_STORAGE_KEY];
  const eventIntent = pendingEvent ? parsePlanningIntent(pendingEvent) : null;
  const suggestedVenueId = eventConflict?.setAside?.venueId;
  const suggestedVenue = eventIntent?.source === "tonight" && eventIntent.acceptedVenueId === suggestedVenueId
    ? venueById.get(eventIntent.acceptedVenueId) : undefined;
  const eventBlock = eventStopBlock(suggestedVenue?.id, stops.map((stop) => stop.venueId));
  // Without a source of its own, Stop 1 cannot anchor a kept route, so the added pub starts it.
  const eventStartsRoute = !stopOneAnchor(handoff?.acceptedAnchor, planAnchor, stops[0]?.venueId);

  function resolveEventSuggestion(add: boolean) {
    const owner = requestOwner.current;
    const session = safeSessionStorage();
    if (!canPersist || activityRef.current !== "idle" || !pendingEvent || !owner?.session || !session) return;
    if (owner.session[PLANNING_INTENT_STORAGE_KEY] !== pendingEvent) return;
    if (!parsePlanningIntent(pendingEvent) || !ownsAcceptance(owner, pendingEvent)) {
      setError("This suggestion changed. Reopen Plan to see the latest draft.");
      return;
    }
    // The stop is added before the suggestion is settled, so a refused add leaves the choice open.
    if (add) {
      const picked = suggestedVenue && pickedPlanStop({ key: Math.max(0, ...stops.map((stop) => stop.key)) + 1, venueId: "", venueName: "", alternatives: [] }, suggestedVenue);
      if (eventBlock || !suggestedVenue || !picked || !applyStopIdentityMutation(
        eventStartsRoute ? [picked, ...stops] : [...stops, picked],
        "Stop added. Refresh the route before locking.",
      )) return;
      setHandPickedVenueId(suggestedVenue.id);
      setHandPickedSource("tonight");
    }
    settlePlanningIntent("dismissed", { storage: session });
    if (readComposerAcceptanceRecords().session?.[PLANNING_INTENT_STORAGE_KEY] !== null) {
      setError("We could not save that choice. Try again.");
      return;
    }
    owner.session[PLANNING_INTENT_STORAGE_KEY] = null;
    setEventResolved(true);
  }

  function addStop() {
    if (stops.length >= MAX_PLAN_STOP_COUNT) return;
    applyStopIdentityMutation(
      [...stops, { key: Math.max(0, ...stops.map((stop) => stop.key)) + 1, venueId: "", venueName: "", alternatives: [] }],
      "Stop added. Refresh the route before locking.",
    );
  }

  /** Add more pubs: the chosen pub joins, and the route walks nearest-first from Stop 1. */
  function addVenue(venue: PlanVenueOption) {
    if (stops.length >= MAX_PLAN_STOP_COUNT) return;
    const added = pickedPlanStop({ key: Math.max(0, ...stops.map((stop) => stop.key)) + 1, venueId: "", venueName: "", alternatives: [] }, venue);
    if (!applyStopIdentityMutation(
      nearestNeighbourOrder([...stops, added], (stop) => venueById.get(stop.venueId)),
      `${venue.name} added. Refresh the route before locking.`,
    )) return;
    setHandPickedVenueId(venue.id);
    setHandPickedSource("map-search");
  }

  /** One card moved to a new place. The haptic is the gesture's: a kept drop. */
  function reorderStops(from: number, to: number) {
    applyStopIdentityMutation(
      moveItem(stops, from, to),
      `Stop ${from + 1} moved to ${to + 1}. Refresh the route before locking.`,
      { reorder: true, settledStatus: `Stop ${from + 1} moved to place ${to + 1}.` },
    );
  }

  function updateOwnStops(next: DraftStop[], message: string) {
    if (activityRef.current !== "idle") return;
    if (groundingProof && composerStopIdentity(next) === composerStopIdentity(stops)) return setRouteStatus(message);
    pendingDraftSave.current = true;
    if (manualMapArrival && heldVenueId && next[0]?.venueId !== heldVenueId) dropAcceptance();
    startOwnCrawl();
    setStops(next);
    setPlanAnchor((anchor) => anchor?.outcome === "anchor-only" && next.length > 1
      ? { ...anchor, outcome: "route" }
      : anchor);
    setGroundingProof(null);
    setCreateOperationKey(null);
    setRouteStatus(message);
  }

  function updateNightContext(edit: Partial<NightContext>) {
    if (!editableContext) return;
    // A picked area is the whole area, so a place named earlier inside it no longer narrows it.
    const patch = nightAreaHasFocus(edit.nightArea) && edit.areaFocus === undefined ? { ...edit, areaFocus: null } : edit;
    if (patch.nightArea !== undefined) setAreaMismatch(null);
    noteNightEdit(routeNightLink, patch);
    if (patch.nightArea !== undefined) choosePlanCity(patch.nightArea ? getNightArea(patch.nightArea).cityId : null);
    pendingDraftSave.current = true;
    const next = { ...editableContext, ...patch };
    if ((routeSorted || routeStale) && nightContextChanged(editableContext, next)) {
      setRouteStale(true);
      setGroundingProof(null);
      setCreateOperationKey(null);
      setRouteStatus("Route needs refreshing after that context change.");
    }
    let draft = patch.nightArea
      ? syncPlanIntakeAreaFromQuery(planIntake, getNightArea(patch.nightArea).name, getNightArea(patch.nightArea).cityId)
      : planIntake;
    draft = { ...draft, answers: {
      ...draft.answers,
      ...(patch.daypart !== undefined ? tuneTimeAnswers(patch.daypart, startTime, draft.answers.exactStartIso) : {}),
      ...(patch.groupSize !== undefined ? { groupSize: patch.groupSize } : {}),
      ...(patch.budget !== undefined ? { budget: patch.budget } : {}),
      ...(patch.budgetLimitPence !== undefined ? { budget: next.budget, budgetLimitPence: patch.budgetLimitPence } : {}),
    } };
    const editedSteps: PlanIntakeStep[] = [
      ...(patch.daypart !== undefined ? ["time-window" as const] : []),
      ...(patch.groupSize !== undefined ? ["group-size" as const] : []),
      ...(patch.budget !== undefined || patch.budgetLimitPence !== undefined ? ["budget" as const] : []),
    ];
    for (const step of editedSteps) {
      draft = settlePlanIntakeStep({ ...draft, currentStep: step }, { skip: !planIntakeStepHasAnswer(draft, step) });
    }
    const reconciled = patch.stopCount === undefined
      ? { draft, context: next }
      : applyPlanStopCount(draft, next, patch.stopCount, "picker");
    if (routeSorted || routeStale) setNightContext(reconciled.context);
    setPlanIntake(reconciled.draft);
    const exactStartInput = reconciled.draft.answers.exactStartIso && londonDateTimeInputFromIso(reconciled.draft.answers.exactStartIso);
    if (patch.daypart !== undefined && exactStartInput) setStartTime(exactStartInput);
    setExplicitNightContext((current) => ({ ...current, ...patch }));
    if (!user || patch.drinkCategory !== undefined || patch.zeroProof !== undefined) {
      writeDeviceNightContext(reconciled.context ?? next, acceptedCityId, undefined, editableContext);
    }
  }

  // A dearer swap waits for a second tap on the same stop of the same route.
  const heldSwap = useRef<{ stops: DraftStop[]; key: number; venueId: string } | null>(null);
  function swapStop(key: number) {
    const index = stops.findIndex((stop) => stop.key === key);
    const current = stops[index];
    if (current && isUnnamedHeldStop(current, index)) {
      clearUnnamedHeldStop(key, index);
      return;
    }
    if (!current?.alternatives.length) return;
    const usedByOtherStops = new Set(stops.filter((stop) => stop.key !== key).map((stop) => stop.venueId));
    const held = heldSwap.current?.stops === stops && heldSwap.current.key === key ? heldSwap.current.venueId : null;
    const ask = { priceLed: isPriceLedAsk(nightContext), confirmedVenueId: held };
    const next = swapDraftStop(current, usedByOtherStops, ask);
    if (next === current) {
      const waiting = heldSwapLine(current, usedByOtherStops, ask);
      heldSwap.current = waiting ? { stops, key, venueId: waiting.venueId } : null;
      setRouteStatus(waiting?.line ?? "No other pub we can vouch for near that stop yet.");
      return;
    }
    const swapped = `Stop ${index + 1} swapped to ${next.venueName}${swapPriceNote(current, next)}.`;
    applyStopIdentityMutation(
      stops.map((stop) => stop.key === key ? next : stop),
      `${swapped} Refresh the route before locking.`,
      { swapToAlternative: true, settledStatus: swapped },
    );
  }

  function prepareConciergeRequest(
    queryOverride?: string,
    intakeOverride?: PlanIntakeDraft,
    context: Partial<NightContext> = requestContext,
  ) {
    // Entry overrides carry the latest values before React re-renders.
    const query = queryOverride ?? conciergeQuery;
    const queryArea = nightAreaFromPlanQuery(query, acceptedCityId);
    const intakeBase = intakeOverride ?? planIntake;
    const { stopCount, stopCountSource } = resolvePlanStopCountIntent(query, intakeBase.answers.stopCount, intakeBase.answers.stopCountSource);
    const queriedArea = queryArea.kind === "none" ? undefined : queryArea.kind === "unsupported-patch" ? null : queryArea.slug;
    const geography = queriedArea === undefined
      ? { areaFocus: context.areaFocus ?? null }
      : { nightArea: queriedArea, areaFocus: nightAreaFocusFromQuery(queriedArea, query) };
    const explicitContext = { ...context, ...geography, stopCount };
    const intake = syncPlanIntakeAreaFromQuery(
      applyPlanStopCount(intakeBase, null, stopCount, stopCountSource).draft,
      query, acceptedCityId,
    );
    if (queryOverride === undefined && intake !== planIntake) {
      updatePlanIntake(intake);
    }
    if (queriedArea !== undefined) {
      setExplicitNightContext((current) => {
        const rest = { ...current };
        delete rest.areaFocus;
        return nightAreaHasFocus(queriedArea) ? { ...rest, ...geography } : { ...rest, nightArea: queriedArea };
      });
    }
    const intakeContextForSort = planIntakeNightContextPatch(intake);
    const intakeUnsupportedPatch = unsupportedPatchForCurrentGenerator(
      intake,
      intakeContextForSort,
    );
    const queryUnsupportedPatchForSort =
      queryArea.kind === "unsupported-patch"
        ? resolveNightPatch(queryArea.patchId)
        : null;
    const blockedUnsupportedPatch = intakeUnsupportedPatch ?? queryUnsupportedPatchForSort;
    if (queryOverride === undefined && !canSortWithCurrentGenerator) return null;
    if (blockedUnsupportedPatch) {
      setConciergeNote(conciergeStatusText(false, blockedUnsupportedPatch, ""));
      return null;
    }
    pendingDraftSave.current = true;
    if (queryOverride !== undefined) setPlanIntake(intake);
    const submittedContext = mergeSubmittedNightContext(
      explicitContext,
      intakeContextForSort,
      queryArea,
    );
    if (!submittedContext.nightArea && queryArea.kind === "none") {
      const area = venueNightArea(venues.find((venue) => venue.id === heldVenueId), acceptedCityId);
      if (area) submittedContext.nightArea = area;
    }
    return { query, intake, submittedContext };
  }

  async function sortWithConcierge(
    queryOverride?: string,
    intakeOverride?: PlanIntakeDraft,
    context: Partial<NightContext> = requestContext,
    firstPint?: string,
  ) {
    const lifetimeSignal = formLifetime.current?.signal;
    if (!lifetimeSignal || activityRef.current !== "idle") return;
    const signal = compositeActionSignal([lifetimeSignal, readProviderAnsweredAccountSignal()]);
    if (signal.aborted) return;
    const request = prepareConciergeRequest(queryOverride, intakeOverride, context);
    if (!request) return;
    const { query, intake, submittedContext } = request;
    routeNightLink.current.edits = NO_NIGHT_EDITS;
    if (query.trim() !== routeNightLink.current.words.trim()) routeNightLink.current.routeFits = false;
    // A crawl the Pal (or Ask the map) drafted for THIS ask is kept. This
    // generation spends it, and only a failure below gives it back.
    // A pub the drinker added from What's on pins the stops, and the Pal draft stays held.
    const pinned = handPickedAttempt({
      stopIds: completeStops.map((stop) => stop.venueId), addedVenueId: handPickedVenueId, source: handPickedSource,
      firstAnchor: stopOneAnchor(handoff?.acceptedAnchor, planAnchor, completeStops[0]?.venueId),
      countFollowsCards: intake.answers.stopCountSource === "route-edit",
    }, intake.answers.stopCount ?? null);
    const startAnchor = handoff?.acceptedAnchor ?? (nightForm && stops[0]?.venueId
      ? { venueId: stops[0].venueId, source: "map-search" as const, acceptedArea: null, startsAt: null } : null);
    const { draft: palDraft, giveBack: givePalDraftBack } = pinned ? { draft: null, giveBack: () => {} } : takePalDraft(palDraftRef, query, viewerId);
    // A start that passed while the page stayed open is not sent. The field
    // takes the current default, and that is the start the request carries.
    let submittedStart = firstPint ?? startTime;
    if (startHasPassed(submittedStart)) {
      submittedStart = nextEvening();
      setStartTime(submittedStart);
      routeNightLink.current.routeFits = false;
    }
    beginActivity("generating");
    setError("");
    setAreaMismatch(null);
    setGenerationFailed(false);
    setRouteStatus(palDraftCheckingLine(palDraft, routeSorted
      ? "Refreshing the route and rechecking every stop for your updated night."
      : "Building the route and checking every stop for your night."));
    let responseStatus: number | null = null;
    let areaMismatchMessage: string | null = null;
    try {
      // The handoff policy owns fallback order and protects an accepted first pub.
      const baseContext = { ...submittedContext };
      const { response, body: rawBody, attempt: taken } = await requestPlanGeneration(
        palDraft,
        pinned ? [pinned] : palDraftAttempts(palDraft, startAnchor, intake.answers.stopCount ?? null),
        (attempt) => ({ ...buildPlanGenerationIntakeBody(
          // A pinned list sends its own length, never the count an empty card left.
          attempt === pinned ? applyPlanStopCount(intake, null, attempt.context.stopCount, "route-edit").draft : intake,
          query,
          null,
          { ...baseContext, ...attempt.context },
          attempt.anchor,
          londonDateTimeInputToIso(submittedStart),
        ), cityId: attempt.anchor?.cityId ?? acceptedCityId }),
        signal,
      );
      if (signal.aborted) return;
      responseStatus = response.status;
      if (!ownsAcceptance(requestOwner.current)) throw new Error(COMPOSER_OWNERSHIP_CHANGED);
      // The kept route's own length is the night it answers.
      Object.assign(submittedContext, taken.context);
      const kept = taken.keeps;
      const body = rawBody as {
        stops?: unknown;
        alternatives?: unknown;
        cultureOpener?: unknown;
        dryRound?: unknown;
        inferredContext?: NightContext;
        groundingProof?: unknown;
        constraintReport?: unknown;
        operationKey?: unknown;
        anchored?: unknown;
        anchorVenueId?: unknown;
        anchorSource?: unknown;
        outcome?: unknown;
        planningConfidence?: unknown;
        message?: unknown;
        error?: unknown;
      } | null;
      if (!response.ok) {
        const code = rawBody && typeof rawBody === "object" ? (rawBody as { code?: unknown }).code : null;
        if (code === "NIGHT_AREA_CITY_MISMATCH") areaMismatchMessage = errorMessageFromBody(rawBody, "PUBMAXX could not sort this one.");
        throw new Error(errorMessageFromBody(body, "PUBMAXX could not sort this one."));
      }
      if (!body) throw new Error("PUBMAXX could not sort this one.");
      const anchorConflict = anchorConflictMessage(body);
      if (anchorConflict) {
        // Answered 200 with no Stops on purpose: the kept pub is what is in the
        // way, and only the server knows which check refused it.
        setConciergeNote(anchorConflict);
        setGenerationFailed(true);
        setRouteStatus(anchorConflict);
        return;
      }
      const suggested = routeStopsFromGenerated(body.stops, body.alternatives);
      if (!suggested.length) {
        // Zero matches is guidance, not failure (friction sweep follow-up 9):
        // the polite status slot, never the red error banner.
        setConciergeNote(NO_VENUES_MATCHED);
        setGenerationFailed(true);
        setRouteStatus(NO_VENUES_MATCHED);
        return;
      }
      pendingDraftSave.current = true;
      setStops(suggested);
      if (nightForm) setOwnCrawl(false);
      setSuccessfulGeneration((generation) => generation + 1);
      setRouteCheckNoticeText(routeCheckNotice(body.planningConfidence));
      setRouteSorted(true);
      setCultureOpener(cleanCultureOpener(body.cultureOpener));
      setDryRoundPrices(cleanDryRoundPrices(body.dryRound));
      const reportLine = planReportLine(body.constraintReport);
      generatedReportRef.current = reportLine
        ? { line: reportLine, venueIds: suggested.map((stop) => stop.venueId).join(",") }
        : null;
      const grounded = isGroundedGeneratedRoute(body, suggested);
      const generatedAnchor = generatedPlanAnchorFromResponse(body);
      // A newer choice made while this request waited wins, and the route it answered goes stale.
      const { reconciled, superseded, conciergeNote, routeStatus: generationStatus } = generatedRouteFeedback({
        inferredContext: body.inferredContext,
        submittedContext,
        generatedAnchor,
        suggested,
        refreshed: routeSorted,
        edits: routeNightLink.current.edits,
      });
      if (reconciled) setNightContext({ ...reconciled, ...routeNightLink.current.edits });
      const timedHandoff = timedPal.current?.query === query ? timedPal.current : null;
      const nightTitle = nightForm || timedHandoff ? planNightTitle(submittedStart, (reconciled ?? submittedContext).nightArea, suggested[0]?.venueName) : null;
      if (nightTitle) {
        const priorSuggestion = timedHandoff?.title;
        if (timedHandoff) timedHandoff.title = nightTitle;
        setTitle((previous) => (!timedHandoff || previous === DEFAULT_PLAN_COMPOSER_TITLE || previous === priorSuggestion) ? nightTitle : previous);
      }
      setRouteNight(routeNightOf(reconciled ?? submittedContext));
      setRouteRevision(routeRevisionFromState(body));
      setRouteStale(superseded);
      Object.assign(routeNightLink.current, { routeFits: !superseded, words: query });
      setStaleUnchecked(false);
      setGroundingProof(!superseded && typeof body.groundingProof === "string" ? body.groundingProof : null);
      setCreateOperationKey(!superseded && typeof body.operationKey === "string" ? body.operationKey : null);
      setPlanAnchor(generatedAnchor);
      markPalRouteActivation();
      if (new URLSearchParams(window.location.search).get("from") === "onboarding") {
        recordWebPushHighIntentAction();
      }
      const account = planAccountProp(Boolean(user));
      trackEvent("plan_started", { account });
      trackEvent("plan_generated", { stops: suggested.length, grounded, account });
      // Say what happened to the drafted pubs, ahead of the usual line.
      const shown = palDraftRouteLines(palDraft, kept, suggested.map((stop) => stop.venueName), {
        conciergeNote,
        routeStatus: generationStatus,
      });
      const dropped = handPickedRouteNote(handPickedVenueId, stops, suggested.map((stop) => stop.venueId));
      setConciergeNote(shown.conciergeNote);
      setRouteStatus(dropped ? `${dropped} ${shown.routeStatus}` : shown.routeStatus);
      setRouteRevealTick((tick) => tick + 1);
      setRouteDrawKey(suggested.map((stop) => stop.venueId).join(">"));
      if (body.inferredContext) {
        trackEvent("night_description_submitted", { area: body.inferredContext.nightArea ?? "", daypart: body.inferredContext.daypart });
      }
    } catch (caught) {
      if (signal.aborted) return;
      givePalDraftBack(requestOwner.current);
      const message = caught instanceof Error ? caught.message : "PUBMAXX could not sort this one.";
      if (areaMismatchMessage) {
        if (editsTheArea(routeNightLink.current.edits)) {
          if (!routeSorted) setRouteStatus("");
          return;
        }
        setAreaMismatch({ message: areaMismatchMessage, query });
        setError("");
        setGenerationFailed(false);
        setRouteStatus("");
        if (routeSorted) { setRouteStale(true); setTuneOpen(true); }
        return;
      }
      // planGenerationFailureStatus is the ONE owner of this sentence, so the
      // error notice cannot tell a reader with no route on screen that "the
      // earlier route is still here". A held Stop 1 alone is not a route: only
      // a sorted one can be "still here" or need a refresh.
      const failureStatus = planGenerationFailureStatus(message, routeSorted);
      trackErrorShown("plan", errorShownKindFromStatus(responseStatus));
      setError(failureStatus);
      setGenerationFailed(true);
      pendingDraftSave.current = true;
      if (routeSorted) setRouteStale(true);
      setRouteStatus(failureStatus);
      setRouteRevealTick((tick) => tick + 1);
    } finally {
      endActivity();
    }
  }

  function validatePlanSubmission(): boolean {
    if (!ownCrawl && (routeSaveRevoked.current || routeStale)) {
      setError("Refresh the route before locking it in. Your previous preview is still safe.");
      setRouteStatus(ROUTE_NEEDS_REFRESH_STATUS);
      return false;
    }
    const validationError = planLockValidationError({
      title: effectiveTitle,
      creatorName,
      startTime,
      completeStopCount: completeStops.length,
      visibleStopCount: stops.length,
      groundingProof,
      singleStopVenueId: completeStops.length === 1 ? completeStops[0]?.venueId : null,
      planAnchor,
    });
    if (validationError) {
      setError(validationError.message);
      return false;
    }
    if (!distinctStops) {
      setError(PLAN_DISTINCT_STOPS_ERROR);
      return false;
    }
    if (stopCountError) {
      setError(stopCountError);
      return false;
    }
    if (!ownsAcceptance(requestOwner.current)) {
      setError(COMPOSER_OWNERSHIP_CHANGED);
      return false;
    }
    return true;
  }

  function clearConsumedComposerDrafts(owner: ComposerRequestOwner | null): void {
    if (replacingStoredDrafts.current) return;
    assertComposerOwnership(ownsAcceptance(owner));
    settleConsumedPlanningIntent(completeStops, owner);
    clearPersistedPlanDrafts({
      planDraft: composerAcceptanceStorage(safeSessionStorage(), owner, "session"),
      routeDraft: composerAcceptanceStorage(safeLocalStorage(), owner, "local"),
    });
    if (ownsAcceptance(owner)) clearPlanIntakeDraft(composerAcceptanceStorage(safeLocalStorage(), owner, "local"));
  }

  function lockFailureMessage(status: number, body: unknown, operationKey: string): string {
    const refusal = lockRefusal(status, body);
    if (refusal) {
      clearPersistentPlanMutationKey("create", operationKey);
      pendingDraftSave.current = true;
      setGroundingProof(null);
      setCreateOperationKey(null);
      setRouteStale(true);
      setStaleUnchecked(refusal.cause === "unchecked");
      if (refusal.cause === "changed") routeNightLink.current.routeFits = false;
      setRouteStatus(refusal.routeStatus);
    }
    const mapped = hydratedHandoff || status === 409 ? composerLockErrorFromResponse(status) : null;
    return mapped || errorMessageFrom(body, "The plan could not be created.");
  }

  async function prepareCreateOperation(createPayload: Record<string, unknown>, signal: AbortSignal) {
    const boundKey = groundingProof ? createOperationKey : null;
    const attempt = await preparePlanMutationKey("create", createPayload, {
      signal,
      boundKey,
      previous: sentCreateOperation.current,
    });
    if (signal.aborted) return null;
    assertComposerOwnership(ownsAcceptance(requestOwner.current));
    if (groundingProof && createOperationKey && attempt.key !== createOperationKey) {
      throw new Error(lockFailureMessage(409, null, createOperationKey));
    }
    sentCreateOperation.current = attempt;
    rememberPlanMutationKey("create", attempt, boundKey);
    return attempt;
  }

  async function lockPlan(resumed = false) {
    const lifetimeSignal = formLifetime.current?.signal;
    if (!lifetimeSignal) return;
    const signal = compositeActionSignal([lifetimeSignal, readProviderAccountSignal()]);
    if (signal.aborted || activityRef.current !== "idle") return;
    if (!user && !requireAccount()) return;
    if (user && identityResolved && !viewerHandle) return router.push<string>(planHandleClaimBeforeSave(user.id, `${location.pathname}${location.search}`));
    if (!validatePlanSubmission()) return;
    if (!requireAccount()) return;
    beginActivity("locking");
    setError("");
    try {
      const exactStartIso = resolveFutureLondonStartIso(
        startTime,
        planIntake.answers.exactStartIso,
        new Date(),
      );
      if (!exactStartIso) throw new Error(PLAN_START_TIME_ERROR);
      // The ready-transition patch writes this context back, so it has to be the count being saved.
      const savedContext = ownCrawl && planContext
        ? { ...planContext, stopCount: normalizePlanStopCount(completeStops.length) }
        : planContext;
      const createPayload = composerCreatePayload({
        title: effectiveTitle,
        creatorName,
        startTime: exactStartIso,
        cityId: acceptedCityId,
        stops: completeStops,
        groundingProof,
        planAnchor,
        context: savedContext,
      });
      const attempt = await prepareCreateOperation(createPayload, signal);
      if (!attempt) return;
      const operationKey = attempt.key;
      const response = await authedActionFetch("/api/plans", {
        signal,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": operationKey,
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify(createPayload),
      }, { requiresIdentity: true });
      assertComposerOwnership(ownsAcceptance(requestOwner.current));
      const body = await response.json();
      if (signal.aborted) return;
      assertComposerOwnership(ownsAcceptance(requestOwner.current));
      if (!response.ok || !body?.plan?.plan?.id) {
        throw new Error(lockFailureMessage(response.status, body, operationKey));
      }
      const planId = body.plan.plan.id as string;
      const attribution = serverPlanCreationAttribution(body);
      if (!attribution) throw new Error("We could not check the route details. Reload the plan before continuing.");
      const { grounded } = attribution;
      trackPlanLockEvents(body, attribution, planId, planAnchor, completeStops);
      if (body.memberToken) {
        writePlanCapability(planId, { token: body.memberToken, collaborationAuthorized: true, role: "host" });
        const metadataPatch = createdPlanMetadataPatch(body.plan as PlanState, savedContext);
        if (metadataPatch) {
          assertComposerOwnership(ownsAcceptance(requestOwner.current));
          const metadataResponse = await fetchPlanSeat(`/api/plans/${planId}`, {
            signal,
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${body.memberToken}`,
            },
            body: JSON.stringify(metadataPatch),
          });
          if (signal.aborted) return;
          assertComposerOwnership(ownsAcceptance(requestOwner.current));
          if (!metadataResponse.ok) {
            discardBody(metadataResponse);
            throw new Error("The route was created, but its details could not be saved. Try again.");
          }
        }
      }
      trackEvent("plan_saved", { stops: completeStops.length, grounded, resumed });
      trackMeaningfulCoreAction("plan_saved");
      const owner = requestOwner.current;
      clearConsumedComposerDrafts(owner);
      clearPersistentPlanMutationKey("create", operationKey);
      haptic("plan-locked");
      rememberLockedReportLine(planId, generatedReportRef.current, completeStops);
      bindPlanActionToSavedPlan(safeSessionStorage(), user?.id, planId);
      router.push(`/plan/${planId}#share`);
    } catch (caught) {
      if (!signal.aborted) setError(caught instanceof Error ? caught.message : "The plan could not be created.");
    } finally {
      endActivity();
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void lockPlan();
  }

  const saveSignIn = <>
    {signInDialog}
    <ResumePlanAction ready={canPersist && !readOnly && identityResolved} planHere={stops.length > 0} onReturn={() => void lockPlan(true)} />
  </>;

  const routeStaleNotice = routeStale && stops.length && (!provisionalStop || !heldVenueId) ? (
    <PlanRouteStaleNotice
      cause={staleUnchecked ? "unchecked" : "changed"}
      sorting={sorting}
      disabled={sorting || !canSortWithCurrentGenerator}
      onRegenerate={() => sortWithConcierge()}
    />
  ) : null;
  const routeStatusLine = (
    <p id="plan-route-status" className={resultMode ? "planResult__status" : "planComposer__routeStatus"} role="status" aria-live="polite" tabIndex={-1}>
      {error && routeStatus === error
        ? null
        : routeStatus || (stops.length
          ? routeStale ? ROUTE_NEEDS_REFRESH_STATUS : PRIVATE_PREVIEW_STATUS
          : "")}
    </p>
  );
  const draftSaveMessage = draftSaveFailure === "all"
    ? "Your changes could not be saved on this device. Keep this page open to keep them."
    : draftSaveFailure === "route"
      ? "Your route could not be saved on this device. Keep this page open to keep it."
      : draftSaveFailure === "route-details"
        ? "Your stops were saved, but your route details, checks and starting pub could not be saved. Keep this page open to keep them."
        : draftSaveFailure === "request"
          ? "Your plan details could not be saved on this device. Keep this page open to keep them."
        : draftSaveFailure === "description"
          ? "Your description could not be saved on this device. Keep this page open to keep it."
          : "";
  const descriptionRestoreMessage = recoveredIntent.descriptionUnavailable && !conciergeQuery.trim() && !askDraftQuery.trim()
    ? "Your latest description could not be restored. Enter it again." : "";
  const draftSaveNotice = draftSaveMessage || descriptionRestoreMessage ? (
    <>
      {draftSaveMessage ? <p className="planComposer__error" role="alert">{draftSaveMessage}</p> : null}
      {descriptionRestoreMessage ? <p className="planComposer__error" role="alert">{descriptionRestoreMessage}</p> : null}
    </>
  ) : null;
  const stopCountControl = (
      <label htmlFor="plan-context-stops">Stops<select id="plan-context-stops" aria-describedby="plan-route-status" value={normalizePlanStopCount(requestedStopCount)} onChange={(event) => {
        const stopCount = normalizePlanStopCount(Number(event.target.value));
        if (editableContext) updateNightContext({ stopCount });
        else updatePlanIntake(applyPlanStopCount(planIntake, null, stopCount, "picker").draft);
      }}>{PLAN_STOP_COUNTS.map((count) => <option key={count} value={count}>{count}</option>)}</select></label>
  );
  const renderConcierge = (inSheet: boolean) => (
    <section className="planComposer__concierge" {...(inSheet ? { "aria-label": "Describe your outing" } : { "aria-labelledby": "plan-concierge-title" })} aria-busy={sorting}>
      {inSheet ? draftSaveNotice : null}
      {inSheet ? null : <h2 id="plan-concierge-title">Describe your outing</h2>}
      <div className="planComposer__conciergeInput">
        <label className="planComposer__srOnly" htmlFor="plan-concierge-query">{PLAN_FIELD_LABEL}</label>
        <input id="plan-concierge-query" type="text" aria-describedby="plan-concierge-status" value={conciergeQuery} onChange={(event) => { pendingDraftSave.current = true; setConciergeQuery(event.target.value); }} onKeyDown={inSheet ? (event) => { if (event.key === "Enter") { event.preventDefault(); if (!sorting && canSortWithCurrentGenerator) sortWithConcierge(); } } : undefined} placeholder="Add a mood, occasion or anything we missed" maxLength={500} />
        {/* ONE PAINTED PRIMARY PER SCREEN. Once a route is on the page,
            `Lock it in` is the thing to do next, and two coral fills on one
            screen is the reader choosing between them. This control keeps
            its place and its words change to what it now does; it is
            demoted rather than removed, because editing the description
            above it has to stay answerable. While it is busy it is only
            aria-disabled: a disabled button loses focus, and inside Tune
            details that drops the reader to the page body behind the sheet. */}
        <button
          type="button"
          className={routeSorted ? "planComposer__resort" : undefined}
          onClick={() => { if (!sorting) sortWithConcierge(); }}
          disabled={!canSortWithCurrentGenerator}
          aria-disabled={sorting || undefined}
          aria-busy={sorting}
        >
          <PourLine busy={sorting} />
          {sorting ? "Planning…" : routeSorted ? PLAN_RESUBMIT_LABEL : "Make a plan"}
        </button>
      </div>
      <p id="plan-concierge-status" className="planComposer__conciergeStatus" role="status" aria-live="polite">
        {conciergeStatus}
      </p>
      {inSheet ? null : routeStaleNotice}
      {!editableContext ? <div className="planComposer__context">{stopCountControl}</div> : null}
      {editableContext ? (
        <fieldset className="planComposer__context" disabled={submitting}>
          <legend>What PUBMAXX understood. Edit anything.</legend>
          {areaPickerSplits ? <p id="plan-context-note" className="planComposer__contextNote">An area that is not ready yet may not give a route.</p> : null}
          {planCityHasAreas(acceptedCityId) ? <PlanGenerationAreaPicker area={editableContext.nightArea ? getNightArea(editableContext.nightArea) : null} filterCityId={areaMismatch ? acceptedCityId : null} groups={areaGroups} split={areaPickerSplits} now={areaPickerNow} error={areaMismatch?.message ?? null} onChange={(slug) => updateNightContext({ nightArea: slug as NightContext["nightArea"] })} /> : areaMismatch ? <p className="planComposer__error" role="alert">{areaMismatch.message}</p> : null}
          <PlanTimeSelect fits={areaTimeFits} area={editableContext.nightArea ?? null} stopCount={normalizePlanStopCount(requestedStopCount)} value={editableContext.daypart} onChange={(daypart) => updateNightContext({ daypart })} />
          <label htmlFor="plan-context-group">Group<select id="plan-context-group" aria-describedby="plan-route-status" value={editableContext.partyType} onChange={(event) => updateNightContext({ partyType: event.target.value as NightContext["partyType"] })}>
            <option value="solo">Solo</option><option value="friends">Friends</option><option value="work">Work</option>
          </select></label>
          <label htmlFor="plan-context-people">People<input id="plan-context-people" aria-describedby="plan-route-status" type="number" min="1" max="30" value={editableContext.groupSize ?? ""} onChange={(event) => updateNightContext({ groupSize: event.target.value ? Number(event.target.value) : null })} /></label>
          {stopCountControl}
          <label htmlFor="plan-context-budget">Budget<select id="plan-context-budget" aria-describedby="plan-route-status" value={editableContext.budget} onChange={(event) => updateNightContext({ budget: event.target.value as NightContext["budget"] })}>
            <option value="value">Value</option><option value="standard">Standard</option><option value="treat">Treat</option>
          </select></label>
          <label htmlFor="plan-context-budget-limit">Max per person<input id="plan-context-budget-limit" aria-describedby="plan-route-status" type="number" inputMode="decimal" min="5" max="500" step="1" value={editableContext.budgetLimitPence === null ? "" : editableContext.budgetLimitPence / 100} onChange={(event) => updateNightContext({ budgetLimitPence: event.target.value ? Math.round(Number(event.target.value) * 100) : null })} /></label>
          <label htmlFor="plan-context-zero-proof">Drinks<select id="plan-context-zero-proof" aria-describedby="plan-route-status" value={selectedDrink} onChange={(event) => {
            const choice = event.target.value;
            updateNightContext({
              zeroProof: choice === "zero-proof",
              drinkServing: null,
              drinkCategory: choice === "any" || choice === "zero-proof" ? null : choice as DrinkCategory,
            });
          }}>
            <option value="any">Any drinks</option><option value="zero-proof">Alcohol-free</option>
            {DRINK_CATEGORIES.filter((category) =>
              category === selectedDrink || !["alcohol-free", "soft-drink", "coffee", "other"].includes(category)
            ).map((category) => <option key={category} value={category}>{categoryLabel(category)}</option>)}
          </select></label>
        </fieldset>
      ) : null}
    </section>
  );
  const templatesBlock = (
    <section className="planComposer__templates" aria-labelledby="plan-templates-title">
      <h2 id="plan-templates-title">Need a starting point?</h2>
      <p className="planComposer__templatesLead">
        Pick a prompt to fill in the description. You can still edit it.
      </p>
      {usualLot ? (
        <div className="planComposer__usualLot" data-testid="plan-usual-lot">
          <p>
            Usual lot: <strong>{usualLot.names.join(", ")}</strong>
          </p>
          <button
            type="button"
            className="planComposer__template"
            disabled={submitting}
            onClick={() => {
              if (activityRef.current === "locking") return;
              pendingDraftSave.current = true;
              setTitle(USUAL_LOT_PLAN_TITLE);
              setConciergeNote(`Re-invite ${usualLot.names.join(", ")} after you lock it in.`);
            }}
          >
            Plan with the usual lot
          </button>
        </div>
      ) : null}
      {/* The row reads London's date itself, so a seasonal template leads it
          in its window and is absent outside it (lib/planTemplates.ts). */}
      <PlanTemplateRow
        disabled={submitting}
        onPick={(template) => {
          if (activityRef.current === "locking") return;
          pendingDraftSave.current = true;
          const merged = mergePlanTemplateFields({
            title,
            conciergeQuery,
            conciergeNote,
            template,
            hasAcceptedGeography: Boolean(
              handoff?.answeredArea
              || planIntake.answers.area
              || nightContext?.nightArea
              || explicitNightContext?.nightArea,
            ),
          });
          setTitle(merged.title);
          setConciergeQuery(merged.conciergeQuery);
          setConciergeNote(merged.conciergeNote);
        }}
      />
    </section>
  );
  // A count of areas we have not reviewed tells a visitor nothing, so the
  // block waits for the first area that is crawl-ready.
  const coverageBlock = readyAreas.length === 0 ? null : (
    <section className="planComposer__coverage" aria-labelledby="plan-coverage-title">
      <details>
        <summary>
          <span id="plan-coverage-title">Area coverage</span>
          <span className="planComposer__coverageMeta">
            {readyAreas.length} of {readyAreas.length + areasInProgress.length} crawl-ready
          </span>
        </summary>
        <div className="planComposer__coverageGroups">
          <section aria-labelledby="plan-coverage-ready">
            <h3 id="plan-coverage-ready">Ready to plan</h3>
            <ul>
              {readyAreas.map((area) => {
                const summary = nightAreaCoverageSummary(area);
                return (
                  <li key={area.slug} data-tone={summary.tone} data-coverage-status={area.coverageStatus}>
                    <div>
                      <strong>{area.name}</strong>
                      <small>{summary.detail}</small>
                    </div>
                    <div className="planComposer__coverageActions">
                      <span>{summary.label}</span>
                      <Link<string> className="planComposer__coverageMapLink" href={nightAreaMapHref(area)} aria-label={`Explore ${area.name} pubs on the map`}>Explore map</Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
          <section aria-labelledby="plan-coverage-progress">
            <h3 id="plan-coverage-progress">Not ready yet</h3>
            <ul>
              {areasInProgress.map((area) => {
                const summary = nightAreaCoverageSummary(area);
                return (
                  <li key={area.slug} data-tone={summary.tone} data-coverage-status={area.coverageStatus}>
                    <div>
                      <strong>{area.name}</strong>
                      <small>{summary.detail}</small>
                    </div>
                    <div className="planComposer__coverageActions">
                      <span>{summary.label}</span>
                      <Link<string> className="planComposer__coverageMapLink" href={nightAreaMapHref(area)} aria-label={`Explore ${area.name} pubs on the map`}>Explore map</Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </details>
    </section>
  );
  // Whether the field is anything OTHER than a start still to come on the
  // night running now: a later night, a start that has already passed, or a
  // time that is not a London one. A passed start is the state that needs the
  // door most - the lock has already refused it - and reading the night alone
  // withheld it there.
  const fieldNight = canPersist ? londonNightsAhead(startTime) : null;
  const fieldWantsTonight = !fieldNight || fieldNight.nights !== 0 || fieldNight.past;
  const tonightLabel = canPersist && fieldWantsTonight ? tonightChoiceLabel() : null;
  const pickStart = (value: string) => { startOwnCrawl(); setError(""); updatePlanStartTime(value); };
  // The create sheet shows the refused time in place of the hint, so the field names the line on screen.
  const timeNoteId = lockHint !== PLAN_START_TIME_HINT ? undefined : building && error === PLAN_START_TIME_ERROR ? "plan-composer-error" : "plan-lock-hint";
  const timeField = (
    <div className="planComposer__field">
      <label htmlFor="plan-time">{building ? "Date and time (London)" : nightContext && !planUsesPintPrices(nightContext) ? "First stop" : "First pint"}</label>
      <input id="plan-time" type="datetime-local" required disabled={submitting} aria-invalid={lockHint === PLAN_START_TIME_HINT ? true : undefined} aria-describedby={timeNoteId} value={startTime} onChange={(event) => pickStart(event.target.value)} />
      {/* Late in the evening the default is tomorrow at 19:00, so the night
          the reader is standing in needs a door of its own. It carries the
          date because an early-hours slot reads as tomorrow on a calendar
          and as tonight on a night out. */}
      {tonightLabel ? (
        <button type="button" className="planComposer__tonight" data-testid="plan-tonight-choice" disabled={submitting}
          onClick={() => { const slot = tonightLondonStartInput(); if (slot) pickStart(slot); }}>
          Tonight, {tonightLabel}
        </button>
      ) : null}
    </div>
  );
  const fieldsBlock = (
    <>
      <div className="planComposer__field planComposer__field--wide">
        <label htmlFor="plan-title">Name the plan</label>
        <input id="plan-title" type="text" maxLength={80} placeholder={building ? "Name the plan" : undefined} disabled={submitting} autoComplete="off" value={showPlanEntry ? "" : title} onChange={(event) => { if (activityRef.current === "locking") return; pendingDraftSave.current = true; if (showPlanEntry) setOwnCrawl(true); setTitle(event.target.value); }} />
        {building && drinkLabel ? <p><strong>Drink ·</strong> {drinkLabel}</p> : null}
        {creatorName ? <p>Shown on the invite as {creatorName}</p> : signedOut ? <p>Sign in to save and share.</p> : null}
      </div>
      {building ? <PlanWhen startInput={startTime} live={canPersist} stopCount={stops.length} walkMinutes={routeWalkMinutes(stops, (stop) => venueById.get(stop.venueId), measured)} disabled={submitting} invalid={lockHint === PLAN_START_TIME_HINT} onChange={pickStart}>{timeField}</PlanWhen> : timeField}
    </>
  );

  const routeArea = routeNight?.nightArea ? getNightArea(routeNight.nightArea) : null;
  const areaName = routeArea ? planAreaName(routeArea.name, routeNight?.areaFocus) : null;
  const viewStops = priceStops.filter((stop) => stop.venueName.trim() && stop.venueId.trim());
  const summaryStops = viewStops.map((stop) => {
    const venue = venueById.get(stop.venueId);
    const estimate = publicPriceAbsent.has(stop.venueId) ? stopZoneEstimate(stop, venue, displayZoneIndex) : null;
    return { ...stop, displayPrice: planStopPrice(stop, venue, estimate, allowPintPrices) };
  });
  const summaryLine = routeSummaryLine(summaryStops, measured, startTime);
  const stripStops = viewStops.map(({ venueId, venueName }, position) => {
    const venue = venueById.get(venueId);
    const location = venue?.lat !== undefined && venue.lng !== undefined
      ? { lat: venue.lat, lng: venue.lng, area: venue.borough ?? "" }
      : undefined;
    return { venueId, venueName, position, location };
  });
  const stopsBlock = (
    <fieldset className="planComposer__stops" disabled={lockBusy}>
      <legend className={resultMode ? "planComposer__srOnly" : undefined}>The plan <span className="planComposer__previewLabel">{routeRevision === null ? "Preview" : `Preview · revision ${routeRevision}`}</span></legend>
      {resultMode ? null : routeStatusLine}
      <PlanCultureOpener opener={cultureOpener} />
      {venueIndexStatus === "failed" ? (
        <p className="planComposer__error planStops__indexError" role="alert">
          The pub list did not load.
          <button
            type="button"
            onClick={() => {
              setVenueIndexStatus("reading");
              setVenueIndexRead((read) => read + 1);
            }}
          >Try again</button>
        </p>
      ) : null}
      <PlanStopList
        stops={priceStops}
        publicPriceAbsent={publicPriceAbsent}
        areaName={areaName}
        heldVenueId={heldVenueId}
        allowHeldStopEdits={manualMapArrival}
        measured={measured}
        venues={venues}
        zoneIndex={displayZoneIndex}
        allowPintPrices={allowPintPrices}
        canAdd={stops.length < MAX_PLAN_STOP_COUNT}
        refreshKey={routeRevealTick}
        removable={stops.length > 1}
        swapLabel={(stop, index) => isLockedHeldStop(stop, index)
          ? acceptedStop1SwapLabel(stop.venueName.trim() || UNRESOLVED_ACCEPTED_STOP_LABEL)
          : isUnnamedHeldStop(stop, index)
            ? `Swap stop ${index + 1}, currently ${UNRESOLVED_ACCEPTED_STOP_LABEL.toLocaleLowerCase()}`
            : stop.alternatives.length > 0
              ? `Swap stop ${index + 1}, currently ${stop.venueName}`
              : `No alternatives for stop ${index + 1}`}
        swapDisabled={(stop, index) => isLockedHeldStop(stop, index)
          || (!isUnnamedHeldStop(stop, index) && stop.alternatives.length === 0)}
        removeLabel={(stop, index) => isLockedHeldStop(stop, index)
          ? acceptedStop1RemoveLabel(stop.venueName.trim() || UNRESOLVED_ACCEPTED_STOP_LABEL)
          : `Remove stop ${index + 1}`}
        removeDisabled={isLockedHeldStop}
        onSwap={swapStop}
        onRemove={removeStop}
        onPick={pickVenue}
        onReorder={reorderStops}
        onAdd={addStop}
        onAddVenue={addVenue}
        startInput={startTime}
      />
      {routeCheckNoticeText ? <p className="planResult__provenance">{routeCheckNoticeText}</p> : null}
    </fieldset>
  );
  const resultStrip = stripStops.length >= 2 ? (
      <PlanRouteMiniMap
        stops={stripStops}
        mapHref={buildCrawlMapHref(stripStops.map((stop) => stop.venueId), planContext)}
        variant="strip"
        drawKey={routeDrawKey ?? undefined}
        onLegs={onMeasuredLegs}
      />
  ) : null;
  const resultHeader = (
    <section className="planResult" aria-labelledby="plan-result-title">
      <div className="planResult__top">
        <h1 id="plan-result-title" className="planResult__title">{routeHeading({ daypart: routeNight?.daypart, areaName, startInput: startTime })}</h1>
        <button type="button" className="planResult__tune" aria-haspopup="dialog" disabled={submitting} onClick={() => setTuneOpen(true)}>
          <SlidersHorizontal size={16} aria-hidden="true" /> <span className="planResult__tuneLabel">Tune details</span>
        </button>
      </div>
      <p className="planResult__summary" data-testid="plan-route-summary">{summaryLine}{drinkLabel ? ` · ${drinkLabel}` : null}</p>
      <Button type="button" variant="secondary" shape="pill" disabled={lockBusy} onClick={editGeneratedStops}>Edit stops</Button>
      {routeStatusLine}
      {routeStaleNotice}
    </section>
  );
  const budgetLimitPence = nightContext && planUsesPintPrices(nightContext)
    && typeof nightContext.budgetLimitPence === "number" ? nightContext.budgetLimitPence : null;
  const budgetLedger = budgetLimitPence !== null && viewStops.length > 0 ? (
    <PlanBudgetLedger
      limitPence={budgetLimitPence}
      stops={planBudgetLedgerStops(viewStops, venueById, (stop) =>
        publicPriceAbsent.has(stop.venueId)
          && stopZoneEstimate(stop, venueById.get(stop.venueId), displayZoneIndex) !== null)}
    />
  ) : null;
  // A dry round prints each stop's listed alcohol-free price with its pint
  // beside it. A pub added by hand that lists none says so on its own row.
  const dryRoundLedger = dryRoundPrices && viewStops.length > 0 ? (
    <PlanDryRoundLedger
      prices={dryRoundPrices}
      stops={viewStops.map((stop) => ({ venueId: stop.venueId, venueName: stop.venueName }))}
    />
  ) : null;
  const resultFinePrint = routeHasKnownPintServings(summaryStops)
    ? <p className="planResult__provenance">One pint per person at each stop.</p>
    : null;

  function openOwnCrawl() {
    setTitle("");
    setPickingOwn(true);
    setOwnCrawl(true);
  }

  function editGeneratedStops() {
    pendingDraftSave.current = true;
    setRouteSorted(false);
    if (routeStale) {
      setGroundingProof(null);
      setCreateOperationKey(null);
    }
    setRouteStale(false);
    setCultureOpener(null);
    setPickingOwn(true);
    setOwnCrawl(true);
  }

  function openSuggestions() {
    if (ownCrawl && !title) setTitle(DEFAULT_PLAN_COMPOSER_TITLE);
    setOwnCrawl(false);
    setSuggestionsOpened(true);
  }

  function clearNightMessage() {
    setError("");
    setConciergeNote("");
    setAreaMismatch(null);
  }

  function changeNight(edit: Partial<PlanNightAnswers>) {
    clearNightMessage();
    if (edit.area && stops.length) updateOwnStops([], "");
    const next = { ...night, ...edit };
    setNight(next);
    pendingDraftSave.current = true;
    setPlanIntake(planNightIntake(next));
    setConciergeQuery(next.description);
    setExplicitNightContext((current) => ({ ...current, nightArea: next.area }));
  }

  function findNightPubs() {
    startOwnCrawl();
    clearNightMessage();
    // The pub list says which area the start pub is in.
    const waiting = Boolean(stops[0]) && venueIndexStatus === "reading";
    setFindWhenRead(waiting);
    if (waiting) return;
    const nightArea = stops[0] ? venueNightArea(venueById.get(stops[0].venueId), acceptedCityId) : nightStartArea?.slug ?? null;
    if (stops[0] && !nightArea && !night.description.trim()) {
      setConciergeNote(`We can't find a route from ${stops[0].venueName || "this pub"}. Start somewhere else, or pick your own pubs.`);
      return;
    }
    const query = night.description.trim();
    const { drinkCategory, drinkServing, zeroProof } = newOrder ?? explicitNightContext ?? {};
    submitFromEntry(query, undefined, planNightIntake(night), {
      nightArea,
      ...(hasDrink ? { drinkCategory, drinkServing, zeroProof } : {}),
    });
  }

  const findNightPubsNow = useEffectEvent(findNightPubs);
  useEffect(() => {
    if (findWhenRead && venueIndexStatus !== "reading") void Promise.resolve().then(findNightPubsNow);
  }, [findWhenRead, venueIndexStatus]);

  const nightAreas = getNightAreasForCity(acceptedCityId);
  const nightStartArea = stops.length ? undefined : nightAreas.find(({ slug }) => slug === (night.area ?? builderArea));
  const nightHasStart = nightForm && Boolean(stops.length || nightStartArea);
  const moreDoor = (
    <PlanMoreDoor live={canPersist} ask={building && !nightHasStart && stops.length === 0 && planCityHasAreas(acceptedCityId) ? openSuggestions : undefined}>
      {nightHasStart ? <PlanNightDescription value={night.description} disabled={sorting} onChange={(description) => changeNight({ description })} onSubmit={findNightPubs} /> : null}
      {more}
    </PlanMoreDoor>
  );
  const nightMessage = error ? <PlanComposerErrorNotice message={error} /> : conciergeNote || areaMismatch ? <p id="plan-route-status" className="planNight__error" role="status">{areaMismatch?.message ?? conciergeNote}</p> : null;
  const perHead = summaryStops.length && summaryStops.every((stop) => routeStopPricePence(stop) !== null) ? { amount: formatPence(totalPlanPricePence(summaryStops)), isPint: summaryStops.every((stop) => stop.displayPrice?.pint) } : null;
  const sheet = (
    <PlanCreateSheet
      meetName={stops[0]?.venueName ?? null}
      saveDisabled={!canPersist || lockBusy} needsPub={stops.length === 0} isSaving={submitting}
      saveNote={<>
        {error ? <PlanComposerErrorNotice message={error} /> : null}
        {canPersist && timeNoteId === "plan-lock-hint" ? <p id="plan-lock-hint" className="planComposer__lockHint">{lockHint}</p> : null}
      </>}
      notice={<PlanManualArrivalNotice arrival={manualArrival} owner={requestOwner}>{draftSaveNotice}</PlanManualArrivalNotice>} details={fieldsBlock}
      perHead={perHead}
      foot={<>
        <p className="planComposer__srOnly" role="status">{routeStatus}</p>
        {resultStrip}
      </>}
    >
      <fieldset className="planOwnCrawl__controls" disabled={submitting || !canPersist} onFocus={startOwnCrawl} onChange={startOwnCrawl} onClick={startOwnCrawl}>
        <PlanManualStops
          stops={stops}
          lockedFirstVenueId={manualMapArrival ? null : heldVenueId ?? planAnchor?.venueId}
          displayStops={priceStops} perHead={perHead?.amount}
          venues={venues} areaCityId={acceptedCityId} areaPricedCounts={areaPricedCounts} initialArea={night.area ?? builderArea} measured={measured}
          onChange={updateOwnStops}
          indexStatus={venueIndexStatus}
          onRetry={() => {
            setVenueIndexStatus("reading");
            setVenueIndexRead((read) => read + 1);
          }}
          prices={{ zoneIndex: displayZoneIndex, publicPriceAbsent, allowPintPrices }}
        />
      </fieldset>
    </PlanCreateSheet>
  );

  return (
    <div className={building && !readOnly ? `planCreateOverlay${nightForm ? " planCreateOverlay--night" : ""}` : undefined} inert={readOnly || undefined}>
    {planCleared && !nightForm ? <GuestPlanCleared /> : null}
    {nightForm ? (
      <PlanNightForm
        live={canPersist} busy={sorting || findWhenRead} pub={stops[0] ?? null} areas={nightAreas} answers={{ ...night, area: nightStartArea?.slug ?? null }} startInput={startTime}
        place={planNightPlace(venueById.get(stops[0]?.venueId ?? ""), summaryStops[0], nightStartArea)} londonStreets={acceptedCityId === "london"}
        pubs={offeredPlanPubs(venues)} indexStatus={venueIndexStatus} message={sorting ? null : nightMessage} more={moreDoor}
        notice={<>
          {planCleared ? <GuestPlanCleared /> : null}
          {drinkLabel || signedOut ? (
            <p>{drinkLabel ? <strong>{drinkLabel}</strong> : null}{drinkLabel && signedOut ? " · " : null}{signedOut ? "Sign in to save and share." : null}</p>
          ) : null}
          <PlanManualArrivalNotice arrival={manualArrival} owner={requestOwner}>{draftSaveNotice}</PlanManualArrivalNotice>
        </>}
        onRetry={() => { setVenueIndexStatus("reading"); setVenueIndexRead((read) => read + 1); }}
        onUse={startOwnCrawl} onChange={changeNight} onFind={findNightPubs} onTime={(value) => { clearNightMessage(); pickStart(value); }}
        onPub={(pub) => { changeNight({ area: null }); updateOwnStops([{ key: 1, venueId: pub.id, venueName: pub.name, alternatives: [] }], `Start at ${pub.name}.`); }}
        onPickOwn={() => { clearNightMessage(); startOwnCrawl(); setPickingOwn(true); }}
      />
    ) : null}
    <form id={showPlanEntry ? undefined : "plan-composer"} className={building ? "planComposer planOwnCrawl" : "planComposer"} data-plan-entry={showPlanEntry ? "" : undefined} data-result={resultMode ? "true" : undefined} onSubmit={submit} noValidate>
      {saveSignIn}
      {/* The painted describe-first form stays under the sheet, hidden, so
          Describe your night can open it before hydration (planEarlyChoice.ts). */}
      {building ? <>
        {nightForm ? null : sheet}
        {showPlanEntry && !canPersist ? <div id={PLAN_EARLY_SUGGEST_ID} className="planComposer__earlyChoice" popover="manual" /> : null}
      </> : null}
      {building ? null : <PlanManualArrivalNotice arrival={manualArrival} owner={requestOwner}>{tuneOpen ? null : draftSaveNotice}</PlanManualArrivalNotice>}
      {generationFailed && !nightForm ? <p>Your request stays here. <PlanMapRecoveryLink /></p> : null}
      {handoff && !ownCrawl && (
        <AcceptedContextPanel
          handoff={eventResolved || manualArrival.notice ? { ...handoff, conflicts: handoff.conflicts.filter(
            (conflict) => conflict.code !== "intent-preserved-existing",
          ) } : handoff}
          eventActions={eventConflict && eventIntent?.source === "tonight" ? <PlanEventChoice
            venueName={suggestedVenue?.name} block={eventBlock} startsRoute={eventStartsRoute} disabled={!canPersist || submitting || sorting} busy={sorting}
            onAdd={() => resolveEventSuggestion(true)} onKeep={() => resolveEventSuggestion(false)} /> : null}
          acceptedVenueName={acceptedVenueName}
          venues={venues}
          onRelease={releaseAcceptance}
          releaseDisabled={lockBusy}
        />
      )}
      {ownCrawl ? null : planComposerShowsDescribeFirst({
        heldVenueId,
        completed: planIntake.completed,
        entryMode,
      }) ? (
        <PlanDescribeFirst
          ready={canPersist}
          starter={starter}
          initialQuery={askDraftQuery || recoveredIntent.conciergeQuery}
          initialStopCount={requestedStopCount}
          initialStopCountSource={planIntake.answers.stopCountSource}
          onStopCountChange={(count) => { pendingDraftSave.current = true; setPlanIntake((current) => applyPlanStopCount(current, null, count, "picker").draft); }}
          onSubmit={submitFromEntry}
          onQueryChange={(query) => { pendingDraftSave.current = true; setConciergeQuery(query); }}
          onPrefillQueryChange={adoptDescribePrefillQuery}
          onGuideMeInstead={openGuide}
          onMakeOwnCrawl={(suggestionsOpened || earlyChoice) && !askDraftQuery && !conciergeQuery && !stops.length ? openOwnCrawl : undefined}
        />
      ) : !(resultMode && planIntake.completed) && planComposerShowsIntake({
        heldVenueId,
        completed: planIntake.completed,
        entryMode,
      }) ? (
        <PlanIntake
          draft={planIntake}
          timeOff={planTimeWindowsOff(areaTimeFits, planIntake.answers.area ? nightAreaForPlanIntakePatch(planIntake.answers.area) : null, normalizePlanStopCount(requestedStopCount))}
          onChange={(draft, editedStep) => {
            if (!draft.completed && !wizardChosen) {
              pendingDraftSave.current = true;
              setWizardChosen(true);
            }
            updatePlanIntake(draft, editedStep);
          }}
        />
      ) : null}
      {composerVisible && !ownCrawl ? (
        <>
          {resultMode ? (
            <>
              <div className="planResult__route">
                {resultHeader}
                {stopsBlock}
                {budgetLedger}
                {dryRoundLedger}
                {resultFinePrint}
              </div>
              {resultStrip}
              {fieldsBlock}
              {coverageBlock}
              {tuneOpen ? null : (
                <p id="plan-concierge-status" className="planComposer__srOnly" role="status" aria-live="polite">{conciergeStatus}</p>
              )}
              <PlanTuneSheet open={tuneOpen} title="Tune details" onClose={() => setTuneOpen(false)}>
                {renderConcierge(true)}
                {templatesBlock}
              </PlanTuneSheet>
            </>
          ) : (
            <>
              {renderConcierge(false)}
              {templatesBlock}
              {coverageBlock}
              {fieldsBlock}
              {stopsBlock}
            </>
          )}
      {error ? <PlanComposerErrorNotice message={error} /> : null}
      {/* THE ANSWER IS PINNED. On a phone this action sat at the natural end of
          a page several screens long, which is under the tab bar and under the
          old floating create action: PlanAstra measured it 40% covered at 390.
          It is now a full-width bar above the reserved chrome, carrying the one
          line that qualifies it, so the two can never separate. */}
      {stops.length ? <div className="planComposer__lock">
        <button
          className="planComposer__submit"
          type="submit"
          disabled={lockBusy}
          onMouseDown={(event) => {
            // Preserve form focus so the bar cannot move between press and release.
            if (event.currentTarget.form?.contains(document.activeElement)
              && !event.currentTarget.parentElement?.contains(document.activeElement)) event.preventDefault();
          }}
          aria-disabled={!lockBusy && !canLockPlan ? true : undefined}
          aria-describedby={lockHint ? "plan-lock-hint" : undefined}
        >{submitting ? "Locking it in…" : "Lock it in"}</button>
        {lockHint ? <p id="plan-lock-hint" className={`planComposer__lockHint${lockValidation?.message === "Add your name." && error !== lockValidation.message ? " planComposer__lockHint--quiet" : ""}`}>{lockHint}</p> : null}
        <p className="planComposer__trust">Anyone with the link can view. Sign in to join.</p>
      </div> : null}
        </>
      ) : null}
    </form>
    {nightForm ? null : moreDoor}
    </div>
  );
}

// The recovery boundary arbitrates saved drafts before the composer mounts.
// eslint-disable-next-line complexity
export default function PlanComposer({ starter = null, areaTimeFits = null, areaPricedCounts, more = null }: {
  /** The rarely used doors, shown behind the sheet's one More disclosure. */
  more?: ReactNode;
  /** The prerendered starter shown in suggestions (lib/planStarter.ts). */
  starter?: PlanEntryStarter | null;
  /** Which times each area's listed opening hours can meet, read with the page. */
  areaTimeFits?: PlanAreaTimeFits | null;
  areaPricedCounts?: PlanAreaPricedCounts;
}) {
  const { user, identityResolved, identityUnavailable } = useAuth();
  const [recoveryVersion, setRecoveryVersion] = useState(0);
  const [switchError, setSwitchError] = useState("");
  const [startedOver, setStartedOver] = useState(false);
  const [openedAsk, setOpenedAsk] = useState<string | null>(null);
  const [askedByHand, setAskedByHand] = useState(false);
  /** Whose plans a switch by hand moved while the account check had failed. */
  const [unverified, setUnverified] = useState<{ owner: string | null } | null>(null);
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [earlyChoice, setEarlyChoice] = useState(false);
  const [, readAnswerAgain] = useReducer((reads: number) => reads + 1, 0);
  // A tap inside the app renders once before the router writes the new address.
  const [addressLanded, setAddressLanded] = useState(false);
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAddressLanded(true);
    const choice = takePlanEarlyChoice(document);
    // Adopted in the hydration commit, so the first live paint keeps the reader's choice.
    if (choice) setEarlyChoice(choice);
  }, []);
  // A departure must discard both mounted inputs and recovery candidates.
  // Ignore stored inputs and URL prefills for the rest of this composer's lifetime.
  const { accountGeneration, planChecking, planCleared } = useTabPlanAccount();
  const ownerHold = useSyncExternalStore(subscribePlanOwnerHold, readPlanOwnerHold, readServerPlanOwnerHold);
  // Only the owner's own Plan, given back while this page stayed open, reopens recovery.
  const discarded = accountGeneration > 0 && (!user || ownerHold.backTo !== user.id);
  const onboarding = hydrated && accountGeneration === 0
    && new URLSearchParams(window.location.search).get("from") === "onboarding"
    && Boolean(describeAskFromLocation().ask);
  const switchSaved = hydrated && !identityResolved && !unverified && hasOnboardingAlternative(safeSessionStorage());
  // A reload forgets whose plans the switch moved. Until the check recovers, they are the device owner's.
  if (switchSaved && identityUnavailable) setUnverified({ owner: deviceAccountOwner(safeLocalStorage()) });
  const waitsForOwner = planChecking || switchSaved || (hydrated && !identityResolved && !unverified && onboarding);
  const records = usePlanRecords(hydrated, `${accountGeneration}:${recoveryVersion}:${ownerHold.revision}:${waitsForOwner || discarded}`);
  const recovery = useMemo(() => {
    if (!records || discarded) return null;
    try {
      const v1 = records.session?.[PLAN_DRAFT_KEY];
      const v2 = records.session?.[PLAN_DRAFT_V2_KEY];
      const routeV1 = records.local?.[PLAN_ROUTE_DRAFT_KEY];
      const routeV2 = records.local?.[PLAN_ROUTE_DRAFT_V2_KEY];
      const routeRecovery = readComposerRouteDraft({ v1: routeV1 ?? null, v2: routeV2 ?? null,
        pair: routeV1 !== undefined && routeV2 !== undefined ? { v1: routeV1, v2: routeV2 } : null,
      });
      const recovery = projectComposerRecovery({
        plan: v1 !== undefined && v2 !== undefined ? parsePlanDraftEnvelope(v2, v1) : null,
        legacyDraft: parsePlanDraft(v1 ?? null),
        legacyDraftMissing: v1 === null,
        intake: parsePlanIntakeDraftWithMetadata(records.local?.[PLAN_INTAKE_STORAGE_KEY] ?? null),
        planningIntent: parsePlanningIntent(records.session?.[PLANNING_INTENT_STORAGE_KEY] ?? ""),
      }, routeRecovery);
      return { ...recovery, previewToCopy: recoveredPreviewForStorage(recovery, routeRecovery),
        unseen: unseenPlanKeys(routeRecovery, recovery) };
    } catch { return null; }
  }, [records, discarded]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read with the records, so a city picked in the open form never judges the plan again
  const destinationCity = useMemo(() => hydrated && accountGeneration === 0 ? explicitPlanCity(window.location.search) : null, [records, addressLanded]);
  const conflict = planRecoveryConflicts(destinationCity, { cities: [recovery?.recoveredDraft?.cityId, recovery?.handoff?.acceptedAnchor?.cityId], areas: [recovery?.intent.explicitNightContext?.nightArea, recovery?.route.route?.nightContext?.nightArea], intake: recovery?.requestIntake, venueIds: recovery?.route.route?.stops.map((stop) => stop.venueId).filter(Boolean) ?? [], hasWork: Boolean(recovery?.recoveredDraft || recovery?.route.route || recovery?.hasStoredIntake || recovery?.handoff?.heldVenueId) });
  const acceptedOwner = useMemo(() => records ? { ...records, hidden: conflict, unseen: recovery?.unseen,
    identity: recovery?.routeWins && !recovery.route.route?.groundingProof ? null : recovery?.handoff?.acceptedAnchor ?? null } : null, [records, recovery, conflict]);
  const recoveredDraft = conflict ? null : recovery?.recoveredDraft ?? null;
  const recoveredRouteDraft = conflict ? null : recovery?.route.route ?? null;
  const handoff = conflict ? null : recovery?.handoff ?? null;
  const recoveredIntake = useMemo(() => selectRecoveredComposerIntake(conflict ? null : recovery), [conflict, recovery]);
  const handoffAsk = hydrated && accountGeneration === 0 ? describeAskFromLocation().handoffAsk : null;
  const ownedAsk = readTabOwnedAskPlanDraft(hydrated ? safeSessionStorage() : null, identityResolved ? user?.id ?? null : undefined);
  const palDraft = Boolean(palPlanDraftFor(ownedAsk.raw, handoffAsk));
  const savedStops = recovery?.recoveredDraft?.stops.length ? recovery.recoveredDraft.stops : recovery?.route.route?.stops ?? [];
  const savedRoute = hasSavedRoute(savedStops, recovery?.handoff?.heldVenueId ?? null);
  const planOwner = identityResolved ? user?.id ?? null : unverified?.owner;
  const alternative = hydrated && accountGeneration === 0 && planOwner !== undefined
    ? readOnboardingAlternative(safeSessionStorage(), planOwner) : null;
  const requestId = hydrated && accountGeneration === 0 ? planLinkRequest({ ask: describeAskFromLocation().ask, city: destinationCity, otherCity: conflict, savedRoute, alternative }) : null;
  const linkAsk = handoffAsk ?? requestId;
  const ownRequest = !onboarding || palDraft || conflict || alternative ? null : savedPlanOpensRequest(requestId, recovery);
  const palRequest = palDraft || (onboarding && !ownRequest);
  const link = ownRequest === "open" ? "open" : palRequest ? null : planLinkOverSavedRoute({ ask: linkAsk, sends: handoffAsk !== null, savedAsk: recovery?.intent.conciergeQuery ?? "", savedRoute, otherCity: conflict });
  const waitingWords = hydrated && accountGeneration === 0 ? planLinkWords(ownedAsk.raw, destinationCity) : null;
  const incomingRequest = palRequest || link === "ask";
  // The composer sends the handoff ask as soon as it mounts, so it waits until the held request's owner is known.
  // Once open for that ask it stays mounted: a later account answer must not replace the reader's work.
  const openedForAsk = linkAsk !== null && openedAsk === linkAsk;
  const waitsForAccount = !openedForAsk && !identityUnavailable && (incomingRequest || (Boolean(handoffAsk) && ownedAsk.held));
  const keepExisting = planLinkKept(linkAsk);
  const freshRequest = Boolean(alternative && requestId && link !== "open" && (requestId !== alternative.requestId || (link === "ask" && (waitingWords !== null || requestId !== alternative.otherRequestId))));
  const hasExisting = Boolean(link || handoff?.heldVenueId || recoveredDraft || recoveredRouteDraft || recoveredIntake.hasDurableDraft);
  const choosing = (incomingRequest || freshRequest) && identityResolved && (hasExisting || Boolean(alternative)) && (!alternative || freshRequest) && !keepExisting && alternative?.phase !== "deferred";
  // Without the account, a request waits beside an older plan and never replaces it.
  const requestWaits = Boolean(handoffAsk || link) && planOwner === undefined && hasExisting && (incomingRequest || ownedAsk.held);
  const savedPlanOpen = alternative?.phase === "ready" && requestId !== null && !freshRequest && (link === "ask" || alternative.currentRequestId !== requestId);
  const holdsLinkCity = conflict && (link === "open" || savedPlanOpen || keepExisting || (incomingRequest && requestWaits));
  useLayoutEffect(() => {
    if (!holdsLinkCity) return;
    holdPlanLinkCity(linkAsk);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRecoveryVersion((version) => version + 1);
  }, [holdsLinkCity, linkAsk]);
  const askBesideForm = (openedForAsk && choosing && !alternative) || (requestWaits && askedByHand);
  function switchPlan(archiveIndex?: number) {
    const owner = planOwner === undefined ? deviceAccountOwner(safeLocalStorage()) : planOwner;
    if (!ownsAcceptance(acceptedOwner) || !switchOnboardingPlan(safeSessionStorage(), safeLocalStorage(), owner, requestId, archiveIndex === undefined && freshRequest, archiveIndex)) {
      // An interrupted switch keeps both plans, and its own screen offers them.
      if (planOwner === undefined && hasOnboardingAlternative(safeSessionStorage())) setUnverified({ owner });
      setSwitchError("We could not switch plans. Check any other open Plan tab, then try again.");
      setRecoveryVersion((version) => version + 1);
      return;
    }
    if (planOwner === undefined) setUnverified({ owner });
    if (archiveIndex === undefined) startPlanLink(linkAsk);
    else passPlanLink(alternative?.currentRequestId === linkAsk ? null : linkAsk);
    setSwitchError("");
    setAskedByHand(false);
    setRecoveryVersion((version) => version + 1);
  }
  function deferSwitch(review = false) {
    if (!deferOnboardingSwitch(safeSessionStorage(), planOwner ?? null, review)) {
      setSwitchError("We could not keep both plans. Try again.");
      return;
    }
    setSwitchError("");
    setRecoveryVersion((version) => version + 1);
  }
  function recoverSwitch(finish: boolean) {
    if (!recoverOnboardingSwitch(safeSessionStorage(), safeLocalStorage(), planOwner ?? null, finish)) {
      setSwitchError("We could not restore the plans. Check any other open Plan tab, then try again.");
      return;
    }
    setSwitchError("");
    setRecoveryVersion((version) => version + 1);
  }
  // The form is MOUNTED AGAIN once hydrated when there is something to recover,
  // so its state initialisers read the recovered drafts and the URL's ask.
  //
  // With nothing to recover the remount would rebuild the same form the server
  // painted, and a fresh paint of every node in it is scored by the browser as
  // a new largest paint: /plan's LCP was the server's own culture line,
  // repainted at the remount, 2.2 to 2.5 s on a throttled phone against a
  // first paint of 0.6 s. So the server form is kept and simply goes live: its
  // state is already what a remount would compute, and every effect that waits
  // on `canPersist` lists it, so each runs the moment it flips.
  const remount = useMemo(() => {
    if (!hydrated) return false;
    const fromUrl = describeAskFromLocation();
    return Boolean(
      conflict || handoff ||
        recoveredDraft ||
        recoveredRouteDraft ||
        recoveredIntake.hasDurableDraft ||
        fromUrl.ask ||
        fromUrl.handoffAsk,
    );
  }, [hydrated, conflict, handoff, recoveredDraft, recoveredRouteDraft, recoveredIntake]);
  const screen = ownerHold.withheld ? "full" : (hydrated && !addressLanded) || holdsLinkCity ? "blank"
    : waitsForOwner || (hydrated && !identityResolved && waitsForAccount) ? "checking" : alternative?.phase === "pending" ? "interrupted"
    : choosing && !askBesideForm ? "question" : "plan";
  useShownPlan(acceptedOwner, screen === "plan" && !discarded && !conflict);
  if (screen === "full" || screen === "blank" || screen === "checking") return <PlanNotReady screen={screen} />;
  const draftBack = remount && !startedOver && !alternative && !incomingRequest && !describeAskFromLocation().ask && !describeAskFromLocation().handoffAsk
    && Boolean(recoveredRouteDraft?.stops.length || recoveredDraft?.stops.length);
  if (screen === "interrupted" && alternative) {
    return <PlanInterruptedSwitch waiting={freshRequest ? requestId : null} error={switchError}
      onRestore={() => recoverSwitch(false)} onContinue={() => recoverSwitch(true)} onOpenCurrent={() => deferSwitch()} />;
  }
  const question = choosing || askBesideForm ? <PlanRequestQuestion
    existing={`${savedStops[0]?.venueName || (!recovery?.handoff?.heldVenueId && recovery?.intent.conciergeQuery) || (recovery?.handoff?.heldVenueId ? "your kept pub" : "the plan you started")}${handoff?.area ? ` · ${acceptedPlanAreaLabel(handoff.area)}` : ""}`}
    request={waitingWords ?? requestId} error={switchError} focusFirst={askedByHand} besideForm={askBesideForm}
    onKeep={() => { markPlanLink(linkAsk, "kept"); readAnswerAgain(); setAskedByHand(false); }} onStart={() => switchPlan()}
  /> : null;
  // An open form stays mounted under the question, so an answer never costs the reader their edits.
  if (screen === "question") return question;
  if (linkAsk !== null && !openedForAsk) setOpenedAsk(linkAsk);
  return <>
    {hydrated ? null : <PlanPaintedHold />}
    {question ?? ((alternative || requestWaits || (incomingRequest && keepExisting)) ? <PlanSwitchOffer
      alternative={alternative} requestId={requestId} freshRequest={freshRequest} error={switchError} onReview={() => deferSwitch(true)}
      onSwitch={(archiveIndex) => requestWaits && archiveIndex === undefined ? setAskedByHand(true) : switchPlan(archiveIndex)}
    /> : null)}
    {draftBack ? <PlanDraftBack owner={acceptedOwner} onStartOver={() => { setStartedOver(true); setRecoveryVersion((version) => version + 1); }} /> : null}
    <PlanOwnerHoldChoice requestAsks={question !== null && !askedByHand} owner={identityResolved ? user?.id ?? null : null} openRequest={hydrated && accountGeneration === 0 && Boolean(describeAskFromLocation().ask || describeAskFromLocation().handoffAsk)} />
    <div inert={alternative?.phase === "deferred" ? true : undefined}>
    <PlanComposerForm
      key={`${remount ? "hydrated" : "server"}:${accountGeneration}:${discarded}:${recoveryVersion}:${ownerHold.revision}`}
      recoveredDraft={recoveredDraft}
      recoveredRouteDraft={recoveredRouteDraft}
      recoveredIntake={recoveredIntake.draft}
      recoveredPreviewToCopy={conflict ? null : recovery?.previewToCopy ?? null}
      recoveredPreviewReference={conflict ? null : recovery?.retainedPreviewReference ?? null}
      recoveredIntent={recoveredIntake.intent}
      hasDurableIntakeDraft={recoveredIntake.hasDurableDraft}
      requestAmbiguous={recovery?.requestAmbiguous ?? false}
      preserveStoredDrafts={conflict || (recovery?.preserveStoredDrafts ?? false)}
      protectStoredDrafts={conflict} provisionalRequest={conflict ? false : recovery?.provisionalRequest ?? false}
      acceptedOwner={acceptedOwner}
      handoff={handoff}
      starter={starter}
      areaTimeFits={areaTimeFits}
      areaPricedCounts={areaPricedCounts}
      more={more} planCleared={planCleared}
      earlyChoice={accountGeneration === 0 && !remount && earlyChoice}
      canPersist={hydrated && alternative?.phase !== "deferred"}
      readOnly={alternative?.phase === "deferred"}
      allowUrlPrefill={accountGeneration === 0 && alternative?.phase !== "deferred" && !keepExisting && !requestWaits && !question && link !== "open"
        && (!alternative || waitingWords !== null || (requestId !== null && alternative.currentRequestId === requestId && !(recoveredDraft || recoveredRouteDraft || recoveredIntake.hasDurableDraft)))}
    />
    </div>
  </>;
}

/**
 * The report line rides to the card only when the locked stops are the ones
 * the planner reported on; an edited route has no report.
 */
function rememberLockedReportLine(
  planId: string,
  generated: { line: string; venueIds: string } | null,
  lockedStops: readonly { venueId: string }[],
): void {
  const sameRoute = generated !== null && generated.venueIds === lockedStops.map((stop) => stop.venueId).join(",");
  rememberPlanReportLine(planId, sameRoute ? generated.line : null);
}

export function planGenerationFailureStatus(message: string, hasPreviousRoute: boolean): string {
  if ([PLAN_INTAKE_CONFLICT_SERVER, PLAN_INTAKE_CONFLICT_READER, PLAN_INTAKE_CONFLICT_NO_ROUTE].includes(message)) {
    return hasPreviousRoute ? PLAN_INTAKE_CONFLICT_READER : PLAN_INTAKE_CONFLICT_NO_ROUTE;
  }
  return hasPreviousRoute ? `The previous route is still here. ${message}` : message;
}
