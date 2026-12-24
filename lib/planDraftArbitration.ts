import {
  NIGHT_PATCHES,
  type NightPatchId,
  type RememberedArea,
} from "@/lib/nightPatches";
import type { NightContext } from "@/lib/nightPlanning";
import type { ParsedPlanDraft, StoredPlanDraft } from "@/lib/planDraft";
import { planIntakeNightContextPatch, type ParsedPlanIntakeDraft, type PlanIntakeDraft } from "@/lib/planIntake";
import type { ParsedPlanRouteDraft } from "@/lib/planRouteDraft";
import { cleanPlanStopCountSource, type PlanStopCount, type PlanStopCountSource } from "@/lib/planStopCount";
import type { PlanningIntentArea, PlanningIntentV1 } from "@/lib/planningIntent";

function requestedIntentSource(plan: ParsedPlanDraft | null, legacyDraft: StoredPlanDraft | null, intake: ParsedPlanIntakeDraft | null): "plan" | "intake" | "unknown" {
  if (provisionalDatesDisagree(plan, legacyDraft)) return "unknown";
  if (plan && !plan.legacy && legacyDraft
    && (legacyDraft.requestedStopCount !== plan.draft.requestedStopCount
      || legacyDraft.conciergeQuery !== plan.draft.conciergeQuery
      || legacyDraft.requestedStopCountSource !== plan.draft.requestedStopCountSource)) return "unknown";
  if (!plan) return "intake";
  if (!intake) return "plan";
  const savedAt = plan.legacy
    ? matchingSessionCopies(plan, legacyDraft) ? plan.draft.provisionalSavedAt : undefined
    : plan.savedAt;
  const planTime = Date.parse(savedAt ?? "");
  const intakeTime = Date.parse(intake.savedAt);
  if (!Number.isFinite(planTime) || !Number.isFinite(intakeTime)) return "unknown";
  return intakeTime > planTime ? "intake" : "plan";
}

export function resolveRequestedPlanIntent(
  plan: ParsedPlanDraft | null,
  legacyDraft: StoredPlanDraft | null,
  intake: ParsedPlanIntakeDraft | null,
): { stopCount: PlanStopCount | undefined; stopCountSource?: PlanStopCountSource; conciergeQuery: string; descriptionUnavailable: boolean; explicitNightContext?: Partial<NightContext> } {
  const planCount = plan?.draft.requestedStopCount;
  const intakeCount = intake?.draft.answers.stopCount;
  const planSource = cleanPlanStopCountSource(plan?.draft.requestedStopCountSource, planCount);
  const intakeSource = cleanPlanStopCountSource(intake?.draft.answers.stopCountSource, intakeCount);
  const local = { ...(intake?.explicitNightContext !== undefined ? { explicitNightContext: intake.explicitNightContext } : {}), stopCount: intakeCount, ...(intakeSource ? { stopCountSource: intakeSource } : {}) };
  const recovered = {
    ...(plan?.draft.explicitNightContext !== undefined && (!legacyDraft
      || JSON.stringify(legacyDraft.explicitNightContext) === JSON.stringify(plan.draft.explicitNightContext))
      ? { explicitNightContext: plan.draft.explicitNightContext } : {}),
    stopCount: planCount,
    ...(planSource ? { stopCountSource: planSource } : {}),
    conciergeQuery: plan?.draft.conciergeQuery ?? "",
    descriptionUnavailable: false,
  };
  const unavailable = { conciergeQuery: "", descriptionUnavailable: true };
  const source = requestedIntentSource(plan, legacyDraft, intake);
  if (source === "intake") return { ...local, ...(plan ? unavailable : { conciergeQuery: "", descriptionUnavailable: false }) };
  if (source === "plan") return recovered;
  if (plan?.legacy && planCount === undefined) return { ...local, ...unavailable };
  const count = plan && legacyDraft && !plan.legacy
    ? legacyDraft.requestedStopCount === planCount ? planCount : undefined
    : planCount === intakeCount ? planCount : undefined;
  return { stopCount: count, ...unavailable };
}

function matchingSessionCopies(plan: ParsedPlanDraft | null, legacyDraft: StoredPlanDraft | null): boolean {
  if (!plan || !legacyDraft) return false;
  return JSON.stringify(plan.draft.stops) === JSON.stringify(legacyDraft.stops)
    && plan.draft.provisionalStop === legacyDraft.provisionalStop
    && plan.draft.provisionalSavedAt === legacyDraft.provisionalSavedAt
    && JSON.stringify(plan.draft.routeReference) === JSON.stringify(legacyDraft.routeReference)
    && JSON.stringify(plan.draft.acceptedAnchor) === JSON.stringify(legacyDraft.acceptedAnchor)
    && JSON.stringify(plan.draft.explicitNightContext) === JSON.stringify(legacyDraft.explicitNightContext)
    && JSON.stringify(plan.draft.requestIntake) === JSON.stringify(legacyDraft.requestIntake);
}

function provisionalDatesDisagree(plan: ParsedPlanDraft | null, legacyDraft: StoredPlanDraft | null): boolean {
  return Boolean(plan?.draft.provisionalStop && legacyDraft?.provisionalStop
    && plan.draft.provisionalSavedAt !== legacyDraft.provisionalSavedAt);
}

function matchingSessionRoute(
  plan: ParsedPlanDraft | null,
  route: Pick<ParsedPlanRouteDraft, "savedAt" | "value"> | null,
  match: "current" | "preview" = "current",
): boolean {
  if (!plan || !route) return false;
  const reference = plan.draft.routeReference;
  if (reference) {
    if (plan.draft.requestedStopCount !== undefined
      && plan.draft.requestedStopCount !== route.value.nightContext?.stopCount) return false;
    if ((match === "current" && (plan.legacy || route.value.routeStale || !route.value.groundingProof))
      || reference.savedAt !== route.savedAt || reference.operationKey !== route.value.operationKey
      || (!plan.legacy && Date.parse(reference.savedAt) > Date.parse(plan.savedAt ?? ""))) return false;
  } else if (match === "preview" || plan.savedAt !== route.savedAt || (!route.value.routeStale && (route.value.groundingProof || route.value.operationKey))) return false;
  const anchor = plan.draft.acceptedAnchor;
  if (match === "preview" && anchor) return false;
  const previewOnly = route.value.routeStale && route.value.nightContext === null
    && route.value.groundingProof === null && route.value.operationKey === null && route.value.routeRevision === null
    && route.value.anchorVenueId === null && route.value.anchorSource === null;
  if (anchor && (!plan.savedAt || (!previewOnly
    && (anchor.venueId !== route.value.anchorVenueId || anchor.source !== route.value.anchorSource)))) return false;
  return JSON.stringify(plan.draft.stops)
    === JSON.stringify(route.value.stops.map(({ key, venueId, venueName }) => ({ key, venueId, venueName })));
}

function matchingIntakeRoute(
  intake: ParsedPlanIntakeDraft,
  route: Pick<ParsedPlanRouteDraft, "savedAt" | "value"> | null,
  match: "current" | "preview" = "current",
): boolean {
  if (!route) return false;
  const patch = planIntakeNightContextPatch(intake.draft);
  const count = intake.draft.answers.stopCount;
  if (count !== undefined && count !== route.value.nightContext?.stopCount) return false;
  if (!(Object.keys(patch) as (keyof typeof patch)[])
    .every((key) => JSON.stringify(patch[key]) === JSON.stringify(route.value.nightContext?.[key]))) return false;
  if (match === "current") {
    if (route.value.routeStale) return route.savedAt === intake.savedAt;
    if (!route.value.groundingProof) return false;
  }
  const reference = intake.routeReference;
  return Boolean(reference && reference.savedAt === route.savedAt && reference.operationKey === route.value.operationKey
    && Date.parse(reference.savedAt) <= Date.parse(intake.savedAt));
}

function sessionSupersedesRoute(plan: ParsedPlanDraft | null, route: (Pick<ParsedPlanRouteDraft, "savedAt" | "value"> & { conflicting?: boolean }) | null, matchingRoute: boolean, sessionCopiesAgree: boolean): boolean {
  return Boolean(plan
    && (!route || (!plan.legacy && sessionCopiesAgree && ((Date.parse(plan.savedAt ?? "") > Date.parse(route.savedAt ?? "") && !matchingRoute)
      || (!route.savedAt && route.conflicting === false)))));
}

function routeSupersedesRequest(plan: ParsedPlanDraft | null, route: Pick<ParsedPlanRouteDraft, "savedAt" | "value"> | null): boolean {
  const routeTime = Date.parse(route?.savedAt ?? "");
  if (!Number.isFinite(routeTime)) return false;
  if (!plan) return true;
  if (!plan.legacy) return routeTime > Date.parse(plan.savedAt ?? "");
  const reference = plan.draft.routeReference;
  return reference !== null && !(reference && reference.savedAt === route?.savedAt
    && reference.operationKey === route?.value.operationKey);
}

function recoverCurrentIntake(plan: ParsedPlanDraft | null, intake: ParsedPlanIntakeDraft | null, intakeWins: boolean, sessionWins: boolean, acceptanceUnavailable: boolean, sessionIntake: PlanIntakeDraft | null, legacyDraft: StoredPlanDraft | null): ParsedPlanIntakeDraft | null {
  if (sessionIntake && plan && !plan.legacy && plan.savedAt && plan.expiresAt) return {
    storageVersion: 1, savedAt: plan.savedAt, expiresAt: plan.expiresAt,
    draft: sessionIntake, legacy: false,
    routeReference: plan.draft.routeReference, explicitNightContext: plan.draft.explicitNightContext,
  };
  if (intakeWins) return intake;
  if (plan && legacyDraft && JSON.stringify(plan.draft.requestIntake) !== JSON.stringify(legacyDraft.requestIntake)) return null;
  if (plan?.draft.explicitNightContext !== undefined
    && JSON.stringify(plan.draft.explicitNightContext) !== JSON.stringify(intake?.explicitNightContext)) return null;
  if (plan && intake && (plan.savedAt === intake.savedAt
    || (!plan.draft.conciergeQuery && plan.draft.routeReference === null && intake.routeReference === null))
    && plan.draft.requestedStopCount === intake.draft.answers.stopCount
    && plan.draft.requestedStopCountSource === intake.draft.answers.stopCountSource
    && JSON.stringify(plan.draft.routeReference) === JSON.stringify(intake.routeReference)) return intake;
  return sessionWins || acceptanceUnavailable ? null : intake;
}

function recoverExplicitRequestInputs(
  intent: ReturnType<typeof resolveRequestedPlanIntent>,
  route: { explicitNightContext?: Partial<NightContext> } | null,
  evidence: {
    retainedPreview: boolean;
    acceptanceUnavailable: boolean;
    routeWins: boolean;
    matchingRoute: boolean;
    requestSource: ReturnType<typeof requestedIntentSource>;
    sessionCopiesAgree: boolean;
  },
): ReturnType<typeof resolveRequestedPlanIntent> {
  const { retainedPreview, acceptanceUnavailable, routeWins, matchingRoute, requestSource, sessionCopiesAgree } = evidence;
  const routeInputsAvailable = retainedPreview
    || (!acceptanceUnavailable && (routeWins || (matchingRoute && requestSource !== "unknown" && sessionCopiesAgree)));
  if (intent.explicitNightContext !== undefined || !routeInputsAvailable) return intent;
  const routeInputs = route?.explicitNightContext;
  return routeInputs === undefined ? intent : { ...intent, explicitNightContext: routeInputs };
}

function recoverSessionIntake(plan: ParsedPlanDraft | null, legacyDraft: StoredPlanDraft | null, requestSource: string, routeWins: boolean): PlanIntakeDraft | null {
  if (requestSource !== "plan" || routeWins) return null;
  return plan?.draft.requestIntake && (!legacyDraft
      || JSON.stringify(plan.draft.requestIntake) === JSON.stringify(legacyDraft.requestIntake))
    ? plan.draft.requestIntake
    : null;
}

function recoveredIntakeState(intake: ParsedPlanIntakeDraft | null, sessionIntake: PlanIntakeDraft | null, hasStoredIntake: boolean) {
  return {
    intakeDraft: intake,
    requestIntake: intake?.draft ?? sessionIntake,
    hasStoredIntake: hasStoredIntake || sessionIntake !== null,
  };
}

type DraftRecoveryInput = {
  plan: ParsedPlanDraft | null;
  legacyDraft: StoredPlanDraft | null;
  legacyDraftMissing?: boolean;
  intake: ParsedPlanIntakeDraft | null;
  route: (Pick<ParsedPlanRouteDraft, "savedAt" | "value"> & {
    conflicting?: boolean;
    ambiguous?: boolean;
    otherSavedAt?: string | null;
    explicitNightContext?: Partial<NightContext>;
  }) | null;
  planningIntent?: PlanningIntentV1 | null;
};

function latestKnownTime(...dates: (string | null | undefined)[]): number {
  return Math.max(-Infinity, ...dates.map((date) => Date.parse(date ?? "")).filter(Number.isFinite));
}

function matchingRequestOnlyIntake(
  local: ParsedPlanIntakeDraft | null,
  source: ReturnType<typeof requestedIntentSource>,
  copiesAgree: boolean,
  requestPlan: ParsedPlanDraft | null,
  requestIntake: PlanIntakeDraft | null,
): ParsedPlanIntakeDraft | null {
  return local && (source === "intake"
    || (copiesAgree && local.savedAt === requestPlan?.savedAt)
    || (requestIntake && JSON.stringify(local.draft) === JSON.stringify(requestIntake))) ? local : null;
}

function requestOnlyRevokesRoute(
  request: StoredPlanDraft,
  other: StoredPlanDraft | null | undefined,
  localIntake: ParsedPlanIntakeDraft | null,
): boolean {
  return request.routeReference === null || (other?.stops.length === 0 && other.routeReference === null)
    || localIntake?.routeReference === null;
}

function recoverRequestOnly(input: DraftRecoveryInput, request: StoredPlanDraft) {
  const { plan, legacyDraft, intake, route } = input;
  const requestPlan = plan?.draft === request ? plan : null;
  const other = requestPlan ? legacyDraft : plan?.draft;
  const copiesAgree = !other || other === request || JSON.stringify(other) === JSON.stringify(request);
  // A route-bound intake cannot supply the inputs of a different, stopless request.
  const local = intake?.routeReference ? null : intake;
  const source = requestedIntentSource(plan, legacyDraft, local);
  const intent = resolveRequestedPlanIntent(plan, legacyDraft, local);
  const requestIntake = copiesAgree && source !== "intake" ? request.requestIntake ?? null : null;
  const localIntake = matchingRequestOnlyIntake(local, source, copiesAgree, requestPlan, requestIntake);
  const revoked = requestOnlyRevokesRoute(request, other, localIntake);
  const acceptedAt = Date.parse(input.planningIntent?.acceptedAt ?? "");
  const latestKnown = latestKnownTime(plan?.savedAt, intake?.savedAt, route?.savedAt, route?.otherSavedAt);
  const requestWins = Boolean(copiesAgree && !route?.ambiguous && (!route
    || (requestPlan?.savedAt && Date.parse(requestPlan.savedAt) > Date.parse(route.savedAt ?? ""))));
  return {
    routeWins: false,
    requestOnly: true,
    preserveStoredDrafts: true,
    provisionalRequest: false,
    datedProvisionalSuccessor: false,
    retainedPreviewReference: null,
    requestAmbiguous: source === "unknown" || !copiesAgree,
    acceptanceUnavailable: Boolean(route && !requestWins),
    sessionWins: requestWins,
    planDraft: copiesAgree ? requestPlan : null,
    recoveredDraft: {
      ...request,
      ...(revoked ? { routeReference: null } : {}),
      entryMode: copiesAgree && source !== "intake" ? request.entryMode : undefined,
    },
    ...recoveredIntakeState(localIntake, requestIntake, Boolean(localIntake)),
    intent,
    // The legacy request has no date. Only a live explicit acceptance can
    // supply an anchor, and it must be newer than every known conflicting date.
    planningIntent: acceptedAt > latestKnown ? input.planningIntent ?? null : null,
  };
}

function correlatedPreviewRouteReference(
  intake: ParsedPlanIntakeDraft | null,
  route: DraftRecoveryInput["route"],
  planningIntent?: DraftRecoveryInput["planningIntent"],
  allowReleased = false,
) {
  if (!intake || !route || route.ambiguous || route.value.groundingProof !== null
    || (!route.value.routeStale && !(allowReleased && isProoflessReleasedRoute(route.value)))) return null;
  if (planningIntent && Date.parse(planningIntent.acceptedAt)
    > latestKnownTime(route.savedAt, route.otherSavedAt, intake.savedAt)) return null;
  return matchingIntakeRoute(intake, route, "preview") ? intake.routeReference ?? null : null;
}

export function isProoflessReleasedRoute(value: ParsedPlanRouteDraft["value"]): boolean {
  return !value.routeStale && value.outcome === "unanchored" && value.anchorVenueId === null && value.anchorSource === null
    && value.groundingProof === null && value.operationKey !== null;
}

function canRecoverLaterRoute(
  route: NonNullable<DraftRecoveryInput["route"]>,
  intake: ParsedPlanIntakeDraft | null,
  planningIntent: DraftRecoveryInput["planningIntent"],
  routeTime: number,
): boolean {
  if (!route.value.routeStale) {
    return !intake || routeTime > Date.parse(intake.savedAt) || matchingIntakeRoute(intake, route);
  }
  return correlatedPreviewRouteReference(intake, route, planningIntent) !== null;
}

function selectDraftRecoveryOrder(
  { plan, legacyDraft, intake, route, planningIntent }: DraftRecoveryInput,
  routeTime: number,
) {
  const request = plan?.draft.stops.length === 0 ? plan.draft : legacyDraft?.stops.length === 0 ? legacyDraft : null;
  // A dated independent route can follow a dated request. A conflicting,
  // undated zero-stop copy cannot establish which side of generation it came from.
  // Intake that refers to the same generated route supports that route. A newer
  // intake with different answers or a different reference still competes with it.
  const routeWins = request ? Boolean(plan && request === plan.draft && plan.savedAt
    && (legacyDraft?.stops.length !== 0 || JSON.stringify(legacyDraft) === JSON.stringify(request))
    && route && !route.ambiguous && routeTime > Date.parse(plan.savedAt)
    && canRecoverLaterRoute(route, intake, planningIntent, routeTime))
    : routeSupersedesRequest(plan, route);
  return { request, routeWins };
}

function cannotRecoverAcceptance(
  { plan, route }: DraftRecoveryInput,
  evidence: {
    sessionWins: boolean;
    intakeWins: boolean;
    matchingRoute: boolean;
    routeWins: boolean;
    sessionCopiesAgree: boolean;
  },
): boolean {
  const { sessionWins, intakeWins, matchingRoute, routeWins, sessionCopiesAgree } = evidence;
  return !sessionWins && (route?.ambiguous === true
    || Boolean(route && intakeWins && !matchingRoute)
    || Boolean(route && plan && !routeWins && (!sessionCopiesAgree || !matchingRoute)));
}

function recoverRetainedRoutePreview(
  { plan, legacyDraft, intake, route, planningIntent }: DraftRecoveryInput,
  evidence: {
    request: StoredPlanDraft | null;
    routeWins: boolean;
    sessionWins: boolean;
    sessionCopiesAgree: boolean;
    intakeDraft: ParsedPlanIntakeDraft | null;
    datedProvisionalPreview: boolean;
  },
) {
  const { request, routeWins, sessionWins, sessionCopiesAgree, intakeDraft, datedProvisionalPreview } = evidence;
  // Local-only recovery needs the same saved route witness as a newer route
  // after a Session request. The witness preserves a preview, not approval.
  const winningPreviewReference = routeWins && (datedProvisionalPreview || request || (!plan && !legacyDraft))
    ? correlatedPreviewRouteReference(intake, route, planningIntent, datedProvisionalPreview) : null;
  const stalePreviewWins = winningPreviewReference !== null;
  const legacyPreview = plan?.legacy && plan.savedAt === null && !routeWins && sessionCopiesAgree;
  const retainedPreviewReference = winningPreviewReference
    ?? ((sessionWins || legacyPreview || (plan?.draft.routeReference && route?.value && isProoflessReleasedRoute(route.value)))
      && matchingSessionRoute(plan, route, "preview")
      ? correlatedPreviewRouteReference(intake, route, undefined, true) : null);
  const retainedLegacyIntake = legacyPreview && retainedPreviewReference ? intakeDraft : null;
  return { stalePreviewWins, retainedPreviewReference, retainedLegacyIntake };
}

function recoverPlanDraftCandidates(
  plan: ParsedPlanDraft | null,
  legacyDraft: StoredPlanDraft | null,
  routeWins: boolean,
  acceptanceUnavailable: boolean,
) {
  const planDraft = routeWins || acceptanceUnavailable ? null : plan;
  const draft = routeWins ? null : acceptanceUnavailable && legacyDraft
    ? { ...legacyDraft, acceptedAnchor: undefined } : legacyDraft ?? plan?.draft ?? null;
  return { planDraft, draft };
}

function provisionalAcceptanceMatches(plan: ParsedPlanDraft, intent: PlanningIntentV1): boolean {
  const { draft } = plan;
  const anchor = draft.acceptedAnchor;
  return Boolean(!draft.routeReference && anchor?.venueId === intent.acceptedVenueId
    && draft.stops[0]?.venueId === anchor.venueId && anchor.source === intent.source
    && anchor.expiresAt === intent.expiresAt && anchor.cityId === intent.cityId
    && anchor.startsAt === intent.startsAt && JSON.stringify(anchor.acceptedArea) === JSON.stringify(intent.acceptedArea)
    && (plan.legacy || (plan.origin === "planning-intent" && Date.parse(plan.savedAt ?? "") >= Date.parse(intent.acceptedAt))));
}

function recoverMarkedProvisionalPlan({ plan, legacyDraft, legacyDraftMissing }: DraftRecoveryInput): ParsedPlanDraft | null {
  if (!plan?.draft.provisionalStop) return null;
  const canonicalOnly = !plan.legacy && plan.draft.provisionalSavedAt && legacyDraftMissing && !legacyDraft;
  return canonicalOnly || matchingSessionCopies(plan, legacyDraft) ? plan : null;
}

function laterDatedProvisionalRoute(
  { route, intake, planningIntent }: DraftRecoveryInput,
  provisionalSavedAt: string,
): "current" | "preview" | null {
  const routeTime = Date.parse(route?.savedAt ?? "");
  if (!route || route.ambiguous || !intake || !(routeTime > Date.parse(provisionalSavedAt))
    || (planningIntent && Date.parse(planningIntent.acceptedAt) > routeTime)) return null;
  if (!route.value.routeStale && matchingIntakeRoute(intake, route)) return "current";
  return correlatedPreviewRouteReference(intake, route, planningIntent, true) ? "preview" : null;
}

function provisionalRequestMasksRoute(
  { plan, legacyDraft, route, intake, planningIntent }: DraftRecoveryInput,
  provisionalPlan: ParsedPlanDraft | null,
): boolean {
  if (!route || route.ambiguous || !Number.isFinite(Date.parse(route.savedAt ?? ""))) return false;
  if (provisionalPlan) return true;
  if (!route.value.routeStale || !planningIntent || plan || legacyDraft) return false;
  return Date.parse(planningIntent.acceptedAt) > latestKnownTime(route.savedAt, route.otherSavedAt, intake?.savedAt);
}

function selectProvisionalRouteOrder(records: DraftRecoveryInput) {
  const markedPlan = recoverMarkedProvisionalPlan(records);
  const { planningIntent } = records;
  const provisionalPlan = markedPlan && (!markedPlan.draft.acceptedAnchor
    || (planningIntent && provisionalAcceptanceMatches(markedPlan, planningIntent))) ? markedPlan : null;
  const matchingDatedProvisional = markedPlan?.draft.provisionalSavedAt;
  const datedSuccessor = matchingDatedProvisional ? laterDatedProvisionalRoute(records, matchingDatedProvisional) : null;
  const generatedRouteWins = datedSuccessor !== null;
  const provisionalRequest = !generatedRouteWins && (records.route
    ? provisionalRequestMasksRoute(records, provisionalPlan)
    : provisionalPlan !== null);
  // An accepted or released Stop 1 can be saved as a request without owning
  // the older route or borrowing its route-bound intake.
  const input = provisionalRequest
    ? { ...records, route: null, intake: records.intake?.routeReference ? null : records.intake }
    : records;
  const useExistingOrder = !markedPlan && !provisionalDatesDisagree(records.plan, records.legacyDraft);
  return { input, provisionalRequest, datedSuccessor, generatedRouteWins, useExistingOrder };
}

export function recoverPlanDrafts(records: DraftRecoveryInput) {
  const { input, provisionalRequest, datedSuccessor, generatedRouteWins, useExistingOrder } = selectProvisionalRouteOrder(records);
  const { plan, legacyDraft, intake, route } = input;
  const routeTime = Date.parse(route?.savedAt ?? "");
  const { request, routeWins: orderedRouteWins } = selectDraftRecoveryOrder(input, routeTime);
  const routeWins = generatedRouteWins || (useExistingOrder && orderedRouteWins);
  if (request && !routeWins) return recoverRequestOnly(input, request);
  const sessionCopiesAgree = matchingSessionCopies(plan, legacyDraft);
  const intakeDraft = routeWins && !(Date.parse(intake?.savedAt ?? "") >= routeTime) ? null : intake;
  const requestSource = requestedIntentSource(plan, legacyDraft, intakeDraft);
  const intakeWins = Boolean(intakeDraft && requestSource === "intake");
  const matchingRoute = (requestSource !== "unknown" || plan?.legacy === true)
    && (intakeWins ? matchingIntakeRoute(intakeDraft!, route) : matchingSessionRoute(plan, route));
  const sessionWins = sessionSupersedesRoute(plan, route, matchingRoute, sessionCopiesAgree);
  const { stalePreviewWins, retainedPreviewReference, retainedLegacyIntake } = recoverRetainedRoutePreview(input, {
    request, routeWins, sessionWins, sessionCopiesAgree, intakeDraft, datedProvisionalPreview: datedSuccessor === "preview",
  });
  const acceptanceUnavailable = stalePreviewWins || cannotRecoverAcceptance(input, {
    sessionWins, intakeWins, matchingRoute, routeWins, sessionCopiesAgree,
  });
  const { planDraft, draft } = recoverPlanDraftCandidates(plan, legacyDraft, routeWins, acceptanceUnavailable);
  const intent = resolveRequestedPlanIntent(routeWins || retainedLegacyIntake ? null : plan, legacyDraft, intakeDraft);
  const recoveredIntent = recoverExplicitRequestInputs(intent, route, {
    retainedPreview: stalePreviewWins || retainedLegacyIntake !== null,
    acceptanceUnavailable, routeWins, matchingRoute, requestSource, sessionCopiesAgree,
  });
  const sessionIntake = recoverSessionIntake(plan, legacyDraft, requestSource, routeWins);
  const currentIntake = stalePreviewWins ? intakeDraft : retainedLegacyIntake
    ?? recoverCurrentIntake(plan, intakeDraft, intakeWins, sessionWins, acceptanceUnavailable, sessionIntake, legacyDraft);
  return {
    routeWins,
    requestOnly: provisionalRequest,
    preserveStoredDrafts: provisionalRequest || request !== null || datedSuccessor !== null,
    provisionalRequest,
    datedProvisionalSuccessor: datedSuccessor !== null,
    retainedPreviewReference,
    planningIntent: routeWins || acceptanceUnavailable ? null : input.planningIntent ?? null,
    requestAmbiguous: requestSource === "unknown",
    acceptanceUnavailable,
    sessionWins,
    planDraft,
    recoveredDraft: draft && plan && legacyDraft && plan.draft.entryMode !== legacyDraft.entryMode
      ? { ...draft, entryMode: undefined } : draft,
    ...recoveredIntakeState(currentIntake, sessionIntake, Boolean(intake)),
    intent: (routeWins && intakeDraft) || retainedLegacyIntake
      ? { ...recoveredIntent, descriptionUnavailable: true } : recoveredIntent,
  };
}

type DraftSurface = "map" | "plan" | "route";

export type DraftArbitrationProvenance =
  | "explicit-url"
  | "plan-v2"
  | "plan-legacy"
  | "intake-v1"
  | "route-v2"
  | "route-legacy"
  | "planning-intent"
  | "remembered-area"
  | "default"
  | "none";

type DraftArbitrationConflictCode =
  | "draft-overlap"
  | "intent-preserved-existing"
  | "inspection-not-anchor"
  | "anchor-replaced"
  | "route-anchor-conflict"
  | "route-proof-stale"
  | "operation-replay";

type DraftArbitrationRecoveryAction =
  | "review-plan-details"
  | "review-existing-plan"
  | "make-it-stop-1"
  | "restore-accepted-stop"
  | "regenerate-route"
  | "none";

/**
 * One side of a conflict, holding only the fields the two sides disagree on.
 * A key that is present with a null value means that side had nothing set.
 */
export type DraftArbitrationSide = {
  venueId?: string | null;
  venueName?: string | null;
  area?: PlanningIntentArea;
  startsAt?: string | null;
};

export type DraftArbitrationConflict = {
  code: DraftArbitrationConflictCode;
  message: string;
  recoveryAction: DraftArbitrationRecoveryAction;
  /** What the Plan still uses. */
  kept?: DraftArbitrationSide;
  /** What arbitration did not apply. Nothing in storage is cleared for it. */
  setAside?: DraftArbitrationSide;
};

type DraftField<T> = {
  value: T;
  source: DraftArbitrationProvenance;
};

type DraftArbitrationDefaults = {
  surface?: DraftSurface;
  area?: PlanningIntentArea;
  startsAt?: string | null;
  acceptedVenueId?: string | null;
  title?: string;
  creatorName?: string;
  conciergeQuery?: string;
};

export type DraftArbitrationUrl = {
  surface: DraftSurface | null;
  selectedVenueId: string | null;
  replaceAnchor: boolean;
};

export type PlanDraftArbitrationInput = {
  url?: Partial<DraftArbitrationUrl> | null;
  planDraft?: ParsedPlanDraft | null;
  routeDraft?: ParsedPlanRouteDraft | null;
  intakeDraft?: ParsedPlanIntakeDraft | null;
  planningIntent?: PlanningIntentV1 | null;
  rememberedArea?: RememberedArea | null;
  defaults?: DraftArbitrationDefaults;
  lastAppliedOperationKey?: string | null;
};

export type PlanDraftArbitrationResult = {
  surface: DraftField<DraftSurface>;
  inspectionVenueId: DraftField<string | null>;
  acceptedVenueId: DraftField<string | null>;
  area: DraftField<PlanningIntentArea>;
  startsAt: DraftField<string | null>;
  title: DraftField<string>;
  creatorName: DraftField<string>;
  conciergeQuery: DraftField<string>;
  routePreview: ParsedPlanRouteDraft | null;
  routeProofPresent: boolean;
  conflicts: DraftArbitrationConflict[];
  hydration: {
    status: "complete";
    defaultsMayWrite: true;
  };
};

function populated(value: string | null | undefined): value is string {
  return typeof value === "string" && Boolean(value.trim());
}

function sourceForPlan(plan: ParsedPlanDraft): DraftArbitrationProvenance {
  return plan.legacy ? "plan-legacy" : "plan-v2";
}

function sourceForRoute(route: ParsedPlanRouteDraft): DraftArbitrationProvenance {
  return route.legacy ? "route-legacy" : "route-v2";
}

function normalizeRememberedArea(value: RememberedArea | null | undefined): PlanningIntentArea {
  if (!value) return null;
  if (value.kind === "borough") return { kind: "borough", name: value.name };
  return NIGHT_PATCHES.some((patch) => patch.id === value.id)
    ? { kind: "night-patch", id: value.id as NightPatchId }
    : null;
}

function sameArea(left: PlanningIntentArea, right: PlanningIntentArea): boolean {
  if (left === null || right === null) return left === right;
  if (left.kind !== right.kind) return false;
  return left.kind === "night-patch" && right.kind === "night-patch"
    ? left.id === right.id
    : left.kind === "borough" && right.kind === "borough" && left.name === right.name;
}

function firstPlanVenue(plan: ParsedPlanDraft | null | undefined): string | null {
  const venueId = plan?.draft.stops.find((stop) => populated(stop.venueId))?.venueId;
  return populated(venueId) ? venueId.trim() : null;
}

function knownVenueName(
  venueId: string | null,
  plan: ParsedPlanDraft | null,
  route: ParsedPlanRouteDraft | null,
): string | null {
  if (!venueId) return null;
  const stop = [...(plan?.draft.stops ?? []), ...(route?.value.stops ?? [])]
    .find((candidate) => candidate.venueId?.trim() === venueId && populated(candidate.venueName));
  return stop?.venueName?.trim() ?? null;
}

type IntentPreservation = { kept: DraftArbitrationSide; setAside: DraftArbitrationSide };

function planText(
  plan: ParsedPlanDraft | null | undefined,
  key: keyof Pick<StoredPlanDraft, "title" | "creatorName" | "conciergeQuery">,
  fallback: string | undefined,
): DraftField<string> {
  const value = plan?.draft[key];
  if (plan && populated(value)) return { value, source: sourceForPlan(plan) };
  return fallback !== undefined
    ? { value: fallback, source: "default" }
    : { value: "", source: "none" };
}

function startsAtField(
  plan: ParsedPlanDraft | null | undefined,
  intake: ParsedPlanIntakeDraft | null | undefined,
  intent: PlanningIntentV1 | null,
  fallback: string | null | undefined,
  conflicts: DraftArbitrationConflict[],
): DraftField<string | null> {
  const planValue = populated(plan?.draft.startTime) ? plan.draft.startTime : null;
  const intakeValue = populated(intake?.draft.answers.exactStartIso)
    ? intake.draft.answers.exactStartIso
    : null;

  if (planValue && intakeValue) {
    const differentTimes = "Your Plan and your guided answers have different start times.";
    if (plan?.legacy) {
      if (planValue !== intakeValue) conflicts.push({
        code: "draft-overlap",
        message: `${differentTimes} We kept the time already in your Plan.`,
        recoveryAction: "review-plan-details",
        kept: { startsAt: planValue },
        setAside: { startsAt: intakeValue },
      });
      return { value: planValue, source: "plan-legacy" };
    }
    const planSavedAt = Date.parse(plan?.savedAt ?? "");
    const intakeSavedAt = Date.parse(intake?.savedAt ?? "");
    const intakeWins = Number.isFinite(intakeSavedAt)
      && (!Number.isFinite(planSavedAt) || intakeSavedAt > planSavedAt);
    if (planValue !== intakeValue) conflicts.push({
      code: "draft-overlap",
      message: intakeWins
        ? `${differentTimes} We used your guided answers because they are newer.`
        : `${differentTimes} We used your Plan because it is newer.`,
      recoveryAction: "review-plan-details",
      kept: { startsAt: intakeWins ? intakeValue : planValue },
      setAside: { startsAt: intakeWins ? planValue : intakeValue },
    });
    return intakeWins
      ? { value: intakeValue, source: "intake-v1" }
      : { value: planValue, source: "plan-v2" };
  }
  if (plan && planValue) return { value: planValue, source: sourceForPlan(plan) };
  if (intakeValue) return { value: intakeValue, source: "intake-v1" };
  if (intent?.startsAt) return { value: intent.startsAt, source: "planning-intent" };
  if (fallback !== undefined) return { value: fallback, source: "default" };
  return { value: null, source: "none" };
}

function areaField(
  intake: ParsedPlanIntakeDraft | null | undefined,
  intent: PlanningIntentV1 | null,
  rememberedArea: RememberedArea | null | undefined,
  fallback: PlanningIntentArea | undefined,
): DraftField<PlanningIntentArea> {
  if (intake?.draft.answers.area) {
    return {
      value: { kind: "night-patch", id: intake.draft.answers.area },
      source: "intake-v1",
    };
  }
  if (intent?.acceptedArea) return { value: intent.acceptedArea, source: "planning-intent" };
  const remembered = normalizeRememberedArea(rememberedArea);
  if (remembered) return { value: remembered, source: "remembered-area" };
  if (fallback !== undefined) return { value: fallback, source: "default" };
  return { value: null, source: "none" };
}

function acceptedVenueField(
  plan: ParsedPlanDraft | null,
  route: ParsedPlanRouteDraft | null,
  intent: PlanningIntentV1 | null,
  selectedVenueId: string | null,
  replaceAnchor: boolean,
  fallback: string | null | undefined,
  conflicts: DraftArbitrationConflict[],
  preserved: IntentPreservation,
): DraftField<string | null> {
  const planVenueId = firstPlanVenue(plan);
  let accepted: DraftField<string | null> = planVenueId
    ? { value: planVenueId, source: sourceForPlan(plan as ParsedPlanDraft) }
    : route?.value.anchorVenueId
      ? { value: route.value.anchorVenueId, source: sourceForRoute(route) }
      : intent
        ? { value: intent.acceptedVenueId, source: "planning-intent" }
        : fallback !== undefined
          ? { value: fallback, source: "default" }
          : { value: null, source: "none" };

  if (route?.value.anchorVenueId && planVenueId && route.value.anchorVenueId !== planVenueId) {
    conflicts.push({
      code: "route-anchor-conflict",
      message: "An earlier route starts at a different pub. Your Plan's first stop has not changed.",
      recoveryAction: "restore-accepted-stop",
      kept: { venueId: planVenueId, venueName: knownVenueName(planVenueId, plan, route) },
      setAside: {
        venueId: route.value.anchorVenueId,
        venueName: knownVenueName(route.value.anchorVenueId, null, route),
      },
    });
  }
  if (selectedVenueId && replaceAnchor) {
    if (accepted.value !== selectedVenueId) conflicts.push({
      code: "anchor-replaced",
      message: "The pub you chose is now Stop 1.",
      recoveryAction: "restore-accepted-stop",
    });
    accepted = { value: selectedVenueId, source: "explicit-url" };
  } else if (selectedVenueId && accepted.value && selectedVenueId !== accepted.value) {
    conflicts.push({
      code: "inspection-not-anchor",
      message: "You're looking at another venue. Your accepted Stop 1 is unchanged.",
      recoveryAction: "make-it-stop-1",
    });
  }
  if (intent && accepted.source !== "planning-intent" && accepted.value
    && accepted.value !== intent.acceptedVenueId) {
    preserved.kept.venueId = accepted.value;
    preserved.kept.venueName = knownVenueName(accepted.value, plan, route);
    preserved.setAside.venueId = intent.acceptedVenueId;
    preserved.setAside.venueName = knownVenueName(intent.acceptedVenueId, plan, route);
  }
  return accepted;
}

/**
 * A newer Venue acceptance never replaces work the person already has. The
 * fields it would have changed are reported as one outcome, with both sides,
 * so the person can see what the Plan still uses.
 */
function addIntentPreservationConflict(
  intent: PlanningIntentV1 | null,
  area: DraftField<PlanningIntentArea>,
  startsAt: DraftField<string | null>,
  preserved: IntentPreservation,
  conflicts: DraftArbitrationConflict[],
): void {
  if (intent?.acceptedArea && area.source !== "planning-intent" && !sameArea(area.value, intent.acceptedArea)) {
    preserved.kept.area = area.value;
    preserved.setAside.area = intent.acceptedArea;
  }
  if (intent?.startsAt && startsAt.source !== "planning-intent" && startsAt.value !== intent.startsAt) {
    preserved.kept.startsAt = startsAt.value;
    preserved.setAside.startsAt = intent.startsAt;
  }
  const { kept, setAside } = preserved;
  const venueKept = "venueId" in kept;
  const details = [
    ...("area" in kept ? ["area"] : []),
    ...("startsAt" in kept ? ["start time"] : []),
  ];
  if (!venueKept && details.length === 0) return;
  const sentences = [
    ...(venueKept
      ? ["You already have a Plan, so we kept its first stop. The pub you picked was not added."]
      : []),
    ...(details.length
      ? [`${venueKept ? "We also kept" : "You already have a Plan, so we kept"} its ${details.join(" and ")}.`]
      : []),
  ];
  conflicts.push({
    code: "intent-preserved-existing",
    message: sentences.join(" "),
    recoveryAction: "review-existing-plan",
    kept,
    setAside,
  });
}

function routeWithReplayState(
  route: ParsedPlanRouteDraft | null | undefined,
  lastAppliedOperationKey: string | null | undefined,
  conflicts: DraftArbitrationConflict[],
): ParsedPlanRouteDraft | null {
  if (!route?.value.stops.length) return null;
  let routeStale = route.value.routeStale;
  if (routeStale) conflicts.push({
    code: "route-proof-stale",
    message: "This saved route has gone stale. Draft it again before you lock it in.",
    recoveryAction: "regenerate-route",
  });
  if (
    populated(lastAppliedOperationKey)
    && route.value.operationKey === lastAppliedOperationKey.trim()
  ) {
    routeStale = true;
    conflicts.push({
      code: "operation-replay",
      message: "You already saved this route in another tab.",
      recoveryAction: "regenerate-route",
    });
  }
  return routeStale === route.value.routeStale
    ? route
    : { ...route, value: { ...route.value, routeStale } };
}

/**
 * Resolve persisted state before any component writes product defaults. The
 * function is pure so duplicate tabs and StrictMode hydration receive the same
 * winner without mutating or clearing rollback data.
 */
export function arbitratePlanDrafts(input: PlanDraftArbitrationInput): PlanDraftArbitrationResult {
  const conflicts: DraftArbitrationConflict[] = [];
  const plan = input.planDraft ?? null;
  const route = routeWithReplayState(
    input.routeDraft,
    input.lastAppliedOperationKey,
    conflicts,
  );
  const intent = input.planningIntent ?? null;
  const selectedVenueId = populated(input.url?.selectedVenueId)
    ? input.url.selectedVenueId.trim()
    : null;

  const preserved: IntentPreservation = { kept: {}, setAside: {} };
  const acceptedVenueId = acceptedVenueField(
    plan,
    route,
    intent,
    selectedVenueId,
    input.url?.replaceAnchor === true,
    input.defaults?.acceptedVenueId,
    conflicts,
    preserved,
  );
  const area = areaField(
    input.intakeDraft,
    intent,
    input.rememberedArea,
    input.defaults?.area,
  );
  const startsAt = startsAtField(
    plan,
    input.intakeDraft,
    intent?.source === "tonight" && preserved.setAside.venueId ? null : intent,
    input.defaults?.startsAt,
    conflicts,
  );
  addIntentPreservationConflict(intent, area, startsAt, preserved, conflicts);

  const surface = input.url?.surface
    ? { value: input.url.surface, source: "explicit-url" as const }
    : { value: input.defaults?.surface ?? "plan", source: "default" as const };

  return {
    surface,
    inspectionVenueId: selectedVenueId
      ? { value: selectedVenueId, source: "explicit-url" }
      : { value: null, source: "none" },
    acceptedVenueId,
    area,
    startsAt,
    title: planText(plan, "title", input.defaults?.title),
    creatorName: planText(plan, "creatorName", input.defaults?.creatorName),
    conciergeQuery: planText(plan, "conciergeQuery", input.defaults?.conciergeQuery),
    routePreview: route,
    routeProofPresent: Boolean(route?.value.groundingProof && !route.value.routeStale),
    conflicts,
    hydration: {
      status: "complete",
      defaultsMayWrite: true,
    },
  };
}
