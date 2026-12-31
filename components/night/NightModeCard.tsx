"use client";

// Night Mode — the "during the night" surface (Wave E2). A persistent bottom
// card that appears across every screen while a plan is on tonight, composed
// entirely from pieces that already exist:
//   • current + next stop           ← plan state (/api/plans/[id]) + the get-in
//                                       report (/api/plans/[id]/getin, same feed
//                                       the plan screen's PlanRoute reads).
//   • who's arrived                 ← plan crew presence (status here/on_the_way).
//   • one-tap "log this pint"       ← deep-link into the map's Pint Drop composer
//                                       for the CURRENT stop's venue.
//   • last-train countdown          ← /api/last-train for the current venue's
//                                       coords (the same last-ride feed as
//                                       LastTrainCard), leave-by ticked locally.
//
// No invented data: any section whose feed is absent is simply omitted. The
// "current stop" cursor is user-advanced (never guessed) via the Here-now tap.
//
// Mounted once in the app shell (app/layout.tsx). Renders nothing unless a plan
// is active and undismissed — so it costs nothing on every other night.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronRight,
  Footprints,
  MapPin,
  MonitorSmartphone,
  PlusCircle,
  TrainFront,
  Trash2,
  X,
} from "lucide-react";

import {
  setActivePlanStopIndex,
  setActivePlanEndingPreview,
  clampStopIndex,
  markNightModeActiveFired,
  type ActivePlanRef,
} from "@/lib/activePlan";
import { useLoopMoment } from "@/components/loop/useLoopMoment";
import { lateFoodHasClosed, useLateFood, type LateFoodRead } from "@/components/night/useLateFood";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { useFocusHandoff } from "@/components/ui/useFocusHandoff";
import { useViewerSession } from "@/components/auth/useViewerSession";
import EmptyState from "@/components/ui/empty-state";
import { readPlanMemberProjection, usePlanMemberRead } from "@/components/plan/usePlanMemberRead";
import { trackEvent, trackMeaningfulCoreAction } from "@/lib/analytics";
import { formatGbp } from "@/lib/formatGbp";
import {
  LATE_FOOD_CONFIDENCES,
  type LateFoodAnalyticsConfidence,
  type LateFoodResultBand,
} from "@/lib/analyticsEvents";
import { authedActionFetch } from "@/lib/authedFetch";
import { captureProviderAccount } from "@/lib/authProviderRevision";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { legKeyFor, readLegRouteOnMap, showLegRouteOnMap } from "@/lib/legRouteOnMap";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { discardBody } from "@/lib/responseBody";
import type { PlanGetInReportDTO, PlanGetInStopDTO } from "@/lib/planGetIn";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import type {
  CrawlEnding,
  EndingSelection,
  PlanCompletionDTO,
  PlanState,
  PlanStopDTO,
} from "@/lib/plan";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { CITIES, pointInCityBounds } from "@/lib/cities";
import { currentTrainService } from "@/lib/tflDailyTimetable";
import { useTrainServiceDay } from "@/lib/useTrainServiceDay";
import { lastRideFetchUrl } from "@/lib/lastRide";
import { useNightModeEndingOwner } from "@/lib/nightModeHandoff";
import type { NightAreaSlug } from "@/lib/nightAreas";
import {
  lateFoodHoursConfidenceLabel,
  lateFoodNearMapUrl,
  type LateFoodTerminal,
} from "@/lib/lateFood";
import {
  getHomeEndingDescription,
  keepGoingDistanceDescription,
  nextStopWalkDescription,
} from "@/lib/nightPresentation";
import { RouteEndingCard,
  GetHomeHandoffRow,
  type RouteEndingId,
  type RouteEndingOptions,
} from "@/components/night/RouteEndingCard";
import { NightCalmLine } from "@/components/night/NightCalmLine";
import { SafeNightStrip } from "@/components/night/SafeNightStrip";
import { CrawlBingoCard } from "@/components/night/CrawlBingoCard";
import { useScreenWakeLock } from "@/components/night/useScreenWakeLock";
import { useActivePlan } from "@/components/night/useActivePlan";
import {
  recordCompletedNight,
  MORNING_REENTRY_VERSION,
} from "@/lib/morningReentry";
import {
  adoptAccountRecap,
  beginRecapWrite,
  ensurePendingPlanRecap,
  readPendingPlanRecap,
  recapWords,
  resolvePendingPlanRecap,
  subscribePendingPlanRecap,
  writePendingPlanRecap,
  type AccountPlanRecap,
  type PendingPlanRecap,
} from "@/lib/planRecap";
import {
  choosePendingPlanRecap,
  discardPendingPlanRecapFromAccount,
  PENDING_PLAN_RECAP_SYNC_DEBOUNCE_MS,
  syncPendingPlanRecapToAccount,
} from "@/lib/planRecapSync.client";
import {
  parsePlanCapabilitySnapshot,
  readPlanCapabilitySnapshot,
  restorePlanCapability,
  fetchPlanSeat,
} from "@/lib/planSessionCapability";
import { useLiveClock } from "@/lib/useLiveClock";
import { loadSlimVenues } from "@/lib/venuesSlim";
import { decisionAt, namedLastTrain, type LastPintDecision, type LastPintDecisionKind } from "@/lib/tfl";
import { leaveByTarget } from "@/lib/tonightGetHome";
import {
  deriveNightModeSheetRouteModel,
  type KeepGoingExtension,
  type LastTrainSlim,
  type VenueCoord,
} from "@/components/night/nightModeSheetModel";
import NightWaysThere from "./NightWaysThere";
import "./nightMode.css";
import PalCheer from "@/components/pal/PalCheer";
import RankAfterVisitCard from "@/components/pubs/RankAfterVisitCard";
import { useAccountScopedState } from "@/components/plan/usePlanMemberRead";
import { announcePalMoment } from "@/lib/palMoments";
import { planStopsAhead } from "@/lib/planStopsAhead";
import { usePlanScheduledEnd } from "@/lib/usePlanScheduledEnd";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

const SWIPE_DISMISS_PX = 72;


function readMemberToken(planId: string): string {
  return parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId)).token;
}

type PlanRouteRevision = string | number;

function completionTelemetryFromBody(value: unknown): {
  ending: CrawlEnding;
  /**
   * Exactly the props the receipt was signed over, assembled here rather than
   * at the call site: the ending, plus the SERVER's own crew answer
   * (`eventProps` on the completion response) where it gave one. A receipt
   * minted before the crew boolean shipped carries the ending alone and is
   * still a countable completion, so the key is ABSENT rather than false, and
   * nothing here derives the answer from the plan on screen.
   */
  planCompletedProps: { ending: CrawlEnding; crewNight?: boolean };
  planCompletedToken: string;
  meaningfulCoreActionToken: string;
} | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { completion?: unknown; eventTokens?: unknown; eventProps?: unknown };
  if (
    !row.completion ||
    typeof row.completion !== "object" ||
    !row.eventTokens ||
    typeof row.eventTokens !== "object"
  )
    return null;
  const ending = (row.completion as { ending?: unknown }).ending;
  const tokens = row.eventTokens as {
    planCompleted?: unknown;
    meaningfulCoreAction?: unknown;
  };
  if (
    !(["food", "get_home", "keep_going"] as const).includes(
      ending as CrawlEnding,
    )
  )
    return null;
  if (
    typeof tokens.planCompleted !== "string" ||
    !tokens.planCompleted ||
    tokens.planCompleted.length > 2_000 ||
    typeof tokens.meaningfulCoreAction !== "string" ||
    !tokens.meaningfulCoreAction ||
    tokens.meaningfulCoreAction.length > 2_000
  )
    return null;
  const crewNight = (row.eventProps as { crewNight?: unknown } | undefined)?.crewNight;
  return {
    ending: ending as CrawlEnding,
    planCompletedProps: {
      ending: ending as CrawlEnding,
      ...(typeof crewNight === "boolean" ? { crewNight } : {}),
    },
    planCompletedToken: tokens.planCompleted,
    meaningfulCoreActionToken: tokens.meaningfulCoreAction,
  };
}

function routeRevisionFromPlan(
  value: PlanState | null,
): PlanRouteRevision | null {
  if (!value) return null;
  const direct = (value as PlanState & { routeRevision?: unknown })
    .routeRevision;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  if (typeof direct === "number" && Number.isInteger(direct) && direct >= 0)
    return direct;
  const nested = (value.plan as PlanState["plan"] & { routeRevision?: unknown })
    .routeRevision;
  if (typeof nested === "string" && nested.trim()) return nested.trim();
  if (typeof nested === "number" && Number.isInteger(nested) && nested >= 0)
    return nested;
  return null;
}

function completePlanPayload(
  ending: CrawlEnding,
  terminalVenueId: string,
  expectedRouteRevision: PlanRouteRevision,
  endingSelection?: EndingSelection,
): Record<string, unknown> {
  return {
    ending,
    terminalVenueId,
    expectedRouteRevision,
    ...(endingSelection ? { endingSelection } : {}),
  };
}

/**
 * A saved ending's snapshot may say `unknown`, which is not a late-food read at
 * all (lib/plan.ts widens the field for the transport and keep-going endings).
 * The sanitizer would drop such a value anyway; refusing it here means we never
 * send an event we know will be thrown away.
 */
function isLateFoodAnalyticsConfidence(
  value: string,
): value is LateFoodAnalyticsConfidence {
  return (LATE_FOOD_CONFIDENCES as readonly string[]).includes(value);
}

function foodEndingSelection(
  terminal: LateFoodTerminal,
): Extract<EndingSelection, { kind: "food" }> {
  return {
    kind: "food",
    optionId: terminal.id,
    externalPlaceId: terminal.id,
    evidenceSnapshot: {
      label: terminal.name,
      confidence: terminal.confidence,
      source: `${terminal.provenance.source} · ${terminal.provenance.sourceUrl}`,
      observedAt: terminal.provenance.observedAt,
      warnings: [terminal.hours.service],
    },
  };
}

function getHomeEndingSelection(
  stationName: string | null,
  leaveByIso: string | null,
): Extract<EndingSelection, { kind: "get_home" }> {
  const label = stationName?.trim() || "Nearest transport anchor";
  return {
    kind: "get_home",
    optionId: `transport:${
      label
        .toLocaleLowerCase()
        .replaceAll(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "nearest"
    }`,
    evidenceSnapshot: {
      label,
      confidence: leaveByIso ? "medium" : "unknown",
      source: leaveByIso
        ? "TfL journey and last-service signal"
        : "PUBMAXX transport anchor",
      ...(!leaveByIso
        ? {
            warnings: [
              "Live leave-by evidence was unavailable when this ending was confirmed.",
            ],
          }
        : {}),
    },
  };
}

function keepGoingEndingSelection(
  extension: KeepGoingExtension,
): Extract<EndingSelection, { kind: "keep_going" }> {
  return {
    kind: "keep_going",
    optionId: extension.id,
    venueId: extension.id,
    evidenceSnapshot: {
      label: extension.name,
      confidence: "low",
      source: "PUBMAXX venue index",
      warnings: [
        "Closing time was unverified when this extension was confirmed.",
      ],
    },
  };
}

function canonicalPlanFromCompleteBody(
  value: unknown,
): PlanState | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { stops?: unknown; plan?: unknown; state?: unknown };
  if (Array.isArray(row.stops) && row.plan && typeof row.plan === "object")
    return value as PlanState;
  if (row.plan && typeof row.plan === "object") {
    const plan = row.plan as { stops?: unknown };
    if (Array.isArray(plan.stops)) return row.plan as PlanState;
  }
  if (row.state && typeof row.state === "object") {
    const state = row.state as { stops?: unknown };
    if (Array.isArray(state.stops)) return row.state as PlanState;
  }
  return null;
}

function recommendedEndingForPlan(
  plan: PlanState | null,
  lateFoodCount: number,
): CrawlEnding {
  if ((plan?.context?.foodNeeds?.length ?? 0) > 0 && lateFoodCount > 0)
    return "food";
  if (plan?.context?.daypart === "get_home") return "get_home";
  if (plan?.context?.daypart === "late_night" && lateFoodCount > 0)
    return "food";
  return "get_home";
}

function endingOptionsForSignals({
  lateFoodCount,
  stationName,
  leaveByIso,
  extensionCount,
}: {
  /** Null when no read has answered. */
  lateFoodCount: number | null;
  stationName: string | null;
  leaveByIso: string | null;
  extensionCount: number;
}): RouteEndingOptions {
  return [
    {
      id: "food",
      title: "Find food",
      description:
        lateFoodCount === null
          ? "Late food near your last stop."
          : lateFoodCount > 0
          ? `${lateFoodCount} reviewed nearby option${lateFoodCount === 1 ? "" : "s"}. Check tonight's hours.`
          : "No late food worth flagging here yet.",
      actionLabel: "See the food",
    },
    {
      id: "get_home",
      title: "Get home",
      description: getHomeEndingDescription(stationName, leaveByIso),
      actionLabel: "Check the way home",
      recommended: true,
    },
    {
      id: "keep_going",
      title: "Keep going",
      description:
        extensionCount > 0
          ? `${extensionCount} nearby spot${extensionCount === 1 ? "" : "s"} for one more. Hours not checked.`
          : "Nowhere close enough for one more yet.",
      actionLabel: "See what's near",
    },
  ];
}

function confirmedEndingForPlan(
  plan: PlanState | null,
  _confirmedChoice: CrawlEnding | null,
): CrawlEnding | null {
  // A local selection is only intent. The result becomes visible after the
  // canonical /complete response returns a persisted ending.
  void _confirmedChoice;
  return plan?.ending ?? null;
}

export default function NightModeCard() {
  const pathname = usePathname();
  const { ref } = useActivePlan();

  // The mobile map already owns the active-plan pill and planner sheet. Keeping
  // this global surface off /map prevents a second fixed sheet from stacking.
  if (pathname === "/map" || pathname.startsWith("/map/")) return null;

  // The web-only marketing landing ("/") owns the fold with its own full-width
  // hero action band ("Find my pint" / "Open the map" / "Plan my night"). A
  // bottom-right floating pill collides with the right end of that band on the
  // narrower, shorter phones where the wrapped headline pushes the actions down
  // into the pill's viewport strip, and it cannot be lifted clear by bottom
  // padding because the actions are mid-document, not page-bottom. The pill's
  // whole job, resume tonight's plan, is served on every in-app route, so it
  // yields on this one surface rather than cover a primary CTA.
  if (pathname === "/") return null;

  if (!ref) return null;
  return <NightModeSurface key={ref.id} entry={ref} />;
}

function NightModeSurface({ entry }: { entry: ActivePlanRef }) {
  const { expanded, open, collapse } = useNightModeEndingOwner(entry.id);
  const [restoreFocus, setRestoreFocus] = useState(false);
  const openSurface = () => {
    setRestoreFocus(false);
    open();
  };
  const collapseSurface = () => {
    setRestoreFocus(true);
    collapse();
  };
  if (!expanded)
    return <NightModePill onOpen={openSurface} restoreFocus={restoreFocus} />;
  // Key by plan id so a plan switch remounts the sheet fresh — React otherwise
  // preserves the prior plan's route/crew/last-train state until refetch lands.
  return <NightModeSheet entry={entry} onCollapse={collapseSurface} />;
}

function NightModePill({
  onOpen,
  restoreFocus,
}: {
  onOpen: () => void;
  restoreFocus: boolean;
}) {
  return (
    <button
      type="button"
      className="nightPill"
      onClick={onOpen}
      autoFocus={restoreFocus}
      aria-label="Show tonight's plan"
    >
      <MapPin size={16} aria-hidden="true" />
      Tonight
    </button>
  );
}

function NightModeSheet({
  entry,
  onCollapse,
}: {
  entry: ActivePlanRef;
  onCollapse: () => void;
}) {
  const { id, stopIndex } = entry;
  const { phase: sessionPhase, unresolved: sessionUnresolved } = useViewerSession();
  const [plan, setPlan] = useAccountScopedState<PlanState>();
  const [report, setReport] = useState<PlanGetInReportDTO | null>(null);
  const [routeFetchSettled, setRouteFetchSettled] = useState(false);
  const sessionAsked = useRef(false);
  const [coords, setCoords] = useState<VenueCoord[] | null>(null);
  const chosenEnding = entry.endingPreview ?? null;
  const [chosenExtension, setChosenExtension] =
    useState<KeepGoingExtension | null>(null);
  const [endingSaving, setEndingSaving] = useState(false);
  const endingSavingRef = useRef(false);
  const [endingError, setEndingError] = useState("");
  const [recap, setRecap] = useState<PendingPlanRecap | null>(() =>
    readPendingPlanRecap(id),
  );
  // True only while we are fetching a completed plan's recap seed on re-entry —
  // the honest "hold on, it's coming" state so a finished night never shows a
  // blank gap between the ending result and its recap invitation.
  const [recapSeeding, setRecapSeeding] = useState(false);
  // What the person chose stays on the finished night after they discard the recap.
  const [savedEnding, setSavedEnding] = useState(recap?.endingSelection ?? null);
  if (recap?.endingSelection && recap.endingSelection !== savedEnding) setSavedEnding(recap.endingSelection);
  const [recapOpen, setRecapOpen] = useState(false);
  const [recapReviewed, setRecapReviewed] = useState(false);
  const [recapSaving, setRecapSaving] = useState(false);
  const recapSavingRef = useRef(false);
  const recapEditsRef = useRef(0);
  const [recapMessage, setRecapMessage] = useState("");
  // Store the last-train result tagged with the venue it belongs to, so a result
  // from a previous stop is never rendered against the current one (the tag is
  // checked at read time — cheaper and lint-cleaner than a clear-in-effect).
  const [lastTrain, setLastTrain] = useState<{
    venueId: string;
    data: LastTrainSlim;
  } | null>(null);
  const serviceEnd = useTrainServiceDay(() => {
    setLastTrain((last) => last && { venueId: last.venueId, data: { station: null } });
  });
  const [dragY, setDragY] = useState(0);
  const dragStart = useRef<number | null>(null);
  // Track the live drag distance in a ref too: a fast pointer-up can fire before
  // the dragY state commit, so release must read the ref, not stale state.
  const dragYRef = useRef(0);
  const closeRef = useRef<HTMLButtonElement>(null);
  // Keep-screen-awake toggle. Default OFF for battery honesty; the lock is only
  // held while the card is open and released on close/unmount by the hook.
  const [keepAwake, setKeepAwake] = useState(false);
  const wakeLock = useScreenWakeLock(keepAwake);

  // Once, on open. The card draws again on a timer, and that must not move the
  // keyboard.
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCollapse();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCollapse]);

  useEffect(() => {
    if (sessionUnresolved || sessionAsked.current) return;
    sessionAsked.current = true;
    void restorePlanCapability(id).catch(() => undefined);
  }, [sessionUnresolved, id]);

  // Plan state + get-in report - the two feeds the plan screen already uses.
  //
  // BOTH FOLLOW THE CAPABILITY, NOT THE MOUNT (battle test M01/M02, the rule
  // usePlanMemberRead owns). Each is capability-gated through
  // resolvePlanProjection, and this card read them once at mount keyed on the
  // plan id alone, so a capability that landed a moment later - which is the
  // ordinary case, because restorePlanCapability has to exchange the member
  // token first - left the card on "Loading tonight's route..." for ever, with
  // no ending, no stops and no recap invitation. #1521 gave PlanSummary and
  // PlanCrew this rule and this card was missed.
  //
  // A body nobody reads is a request that never finishes (lib/responseBody.ts),
  // so every non-ok exit drains.
  const readPlanState = useCallback((isActive: () => boolean) => {
    // One request per Plan, shared with every other surface asking (F-34).
    void readPlanMemberProjection(id)
      .then((body) => body as PlanState | null)
      .then((body: PlanState | null) => {
        if (!isActive()) return;
        if (body && Array.isArray(body.stops)) {
          setPlan(body);
          return;
        }
        // A READ THAT ANSWERS PREVIEW IS AN ANSWER (#1521), so the card puts
        // down what it was holding. Before this the preview body simply had no
        // `stops`, the branch above was skipped, and a member whose capability
        // had been revoked kept the route and the get-in report on screen: the
        // server withheld the data and the client did not (F-33).
        if (isPlanPreviewProjection(body)) {
          setPlan(null);
          setReport(null);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (isActive()) setRouteFetchSettled(true);
      });
    void fetchPlanSeat(`/api/plans/${id}/getin`, { cache: "no-store" })
      .then((response) => {
        if (!response.ok) {
          discardBody(response);
          return null;
        }
        return response.json();
      })
      .then((body: PlanGetInReportDTO | null) => {
        if (isActive() && body && Array.isArray(body.stops)) setReport(body);
      })
      .catch(() => undefined);
  }, [id, setPlan]);
  usePlanMemberRead(id, readPlanState);

  useEffect(
    () =>
      subscribePendingPlanRecap(id, () => {
        setRecap(readPendingPlanRecap(id));
      }),
    [id],
  );

  // When signed in, park the local draft under owner scope so a refresh can
  // resume from the account copy. Debounced so caption typing stays under the
  // write rate limit. Fail soft: device localStorage remains.
  useEffect(() => {
    // A write that started during a save could land after it and bring the draft back.
    if (!recap || recapSaving) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void syncPendingPlanRecapToAccount(recap, controller.signal);
    }, PENDING_PLAN_RECAP_SYNC_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [recap, recapSaving, sessionPhase]);

  useEffect(() => {
    if (plan?.plan.status !== "completed" && !plan?.ending) return;
    const controller = new AbortController();
    const title = plan.plan.title;
    // Seed the completed night's recap on re-entry. Prefer the fresher of the
    // local draft and the owner-scoped account copy before re-deriving from the
    // completion snapshot.
    void (async () => {
      setRecapSeeding(true);
      try {
        const before = readPendingPlanRecap(id);
        const editsBefore = recapEditsRef.current;
        let owned: AccountPlanRecap | null = null;
        try {
          const ownedResponse = await authedActionFetch("/api/me/pending-plan-recaps", {
            signal: controller.signal,
          }, { requiresIdentity: true });
          if (ownedResponse.ok && !controller.signal.aborted) {
            const ownedBody = (await ownedResponse.json().catch(() => null)) as {
              drafts?: AccountPlanRecap[];
            } | null;
            owned = ownedBody?.drafts?.find((draft) => draft.planId === id) ?? null;
          } else {
            discardBody(ownedResponse);
          }
        } catch {
          // Signed out or store unavailable: fall through with local only.
        }
        if (controller.signal.aborted) return;
        const local = readPendingPlanRecap(id);
        const typedDuringRead = recapEditsRef.current !== editsBefore
          || (local !== null && (!before || recapWords(local) !== recapWords(before)));
        const { recap: chosen, discardOwned, adoptOwned } = choosePendingPlanRecap({
          local,
          owned,
          typedDuringRead,
        });
        if (owned && discardOwned) void discardPendingPlanRecapFromAccount(id, owned.completionId, [owned.revision]);
        if (chosen) {
          if (owned && adoptOwned) adoptAccountRecap(owned);
          if (chosen !== local) writePendingPlanRecap(chosen);
          if (chosen !== local || !typedDuringRead) setRecap(chosen);
          return;
        }
        // The completion is member-only (§4.10), so the read carries the
        // same capability the ending POST does.
        const memberToken = readMemberToken(id);
        if (!memberToken) return;
        const response = await fetchPlanSeat(`/api/plans/${id}/complete`, {
          cache: "no-store",
          signal: controller.signal,
        }, { seat: memberToken });
        if (!response.ok || controller.signal.aborted) {
          discardBody(response);
          return;
        }
        const body = (await response.json()) as { completion?: PlanCompletionDTO | null };
        if (controller.signal.aborted || !body?.completion) return;
        setSavedEnding(body.completion.endingSelection ?? null);
        const existing = readPendingPlanRecap(id);
        if (!existing || existing.completionId !== body.completion.id)
          setRecap(ensurePendingPlanRecap(body.completion, title));
        // Arm the morning-after card. This is a fresh open (not the session the
        // night was completed in), so it is eligible to show now / next open.
        recordCompletedNight(
          {
            version: MORNING_REENTRY_VERSION,
            planId: id,
            title,
            completedAt: body.completion.completedAt,
          },
          { suppressThisSession: false },
        );
      } catch {
        // A failed seed simply leaves no local recap; nothing is invented.
      } finally {
        if (!controller.signal.aborted) setRecapSeeding(false);
      }
    })();
    return () => controller.abort();
  }, [id, plan]);

  // Venue coordinates for the last-train lookup — the slim index the app already
  // ships and caches (same file the plan composer reads).
  useEffect(() => {
    let active = true;
    loadSlimVenues()
      .then((rows) => {
        if (active) setCoords(rows);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const {
    stops,
    cursor,
    currentStop,
    nextStop,
    currentSignal,
    currentCoord,
    nextCoord,
    nextStopWalkMinutes,
    keepGoingExtensions,
    currentTrain,
    arrived,
  } = useMemo(
    () =>
      deriveNightModeSheetRouteModel({
        plan,
        report,
        stopIndex,
        coords,
        lastTrain,
      }),
    [coords, lastTrain, plan, report, stopIndex],
  );

  // Discard the previous stop's answer even when we return before the next read settles.
  if (lastTrain && !currentTrain) setLastTrain(null);

  usePlanScheduledEnd(plan?.plan.startTime);
  const closures = new Map(plan ? planStopsAhead(plan, stops).map((stop) => [stop.position, stop.closure]) : []);
  const currentClosure = currentStop ? closures.get(currentStop.position) : null;
  const nextClosure = nextStop ? closures.get(nextStop.position) : null;

  // At the final stop there is no next leg, so a way chosen for the last one
  // leaves the map (the map also draws one only for tonight's current leg).
  const atFinalStop = currentStop !== null && currentStop !== undefined && !nextStop;
  useEffect(() => {
    if (atFinalStop && readLegRouteOnMap()) showLegRouteOnMap(null);
  }, [atFinalStop]);

  const lateFood = useLateFood(plan?.context?.nightArea, currentStop?.venueId, currentCoord);

  // Only a settled London read can give a train time or direct someone to TfL.
  useEffect(() => {
    if (!currentCoord || !pointInCityBounds(currentCoord.lat, currentCoord.lng, CITIES.london)) return;
    const venueId = currentCoord.id;
    const url = lastRideFetchUrl("london", currentCoord.lat, currentCoord.lng);
    if (!url) return;
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((body: LastTrainSlim | null) => {
        if (controller.signal.aborted) return;
        const data = body?.station && currentTrainService(body, serviceEnd) ? body : { station: null };
        setLastTrain({ venueId, data });
      });
    return () => controller.abort();
  }, [currentCoord, serviceEnd]);

  // Fire night_mode_active once per plan per mount-session, when the card has a
  // real plan to show (R3 metrics rail — event already typed in lib/analytics).
  useEffect(() => {
    if (!plan) return;
    if (!markNightModeActiveFired(id)) return;
    trackEvent("night_mode_active", {
      stops: stops.length,
      crew: plan.crew.length,
    });
  }, [plan, id, stops.length]);

  const advance = useCallback(() => {
    setActivePlanStopIndex(clampStopIndex(cursor + 1, stops.length));
  }, [cursor, stops.length]);

  const completeEnding = useCallback(
    async (
      ending: CrawlEnding,
      terminalVenueId: string,
      endingSelection: EndingSelection,
    ) => {
      if (!plan || endingSavingRef.current) return;
      endingSavingRef.current = true;
      setEndingSaving(true);
      setEndingError("");
      try {
        let memberToken = readMemberToken(id);
        if (!memberToken) {
          await restorePlanCapability(id);
          memberToken = readMemberToken(id);
        }
        const expectedRouteRevision = routeRevisionFromPlan(plan);
        if (!memberToken) {
          setEndingError("Join this plan before saving its ending.");
          return;
        }
        if (expectedRouteRevision === null) {
          setEndingError(
            "We could not read the current version of this route, so nothing was saved. Refresh the plan and try again.",
          );
          return;
        }
        const response = await fetchPlanSeat(`/api/plans/${id}/complete`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify(
            completePlanPayload(
              ending,
              terminalVenueId,
              expectedRouteRevision,
              endingSelection,
            ),
          ),
        }, { seat: memberToken });
        const body = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(
            response.status === 409 || response.status === 412
              ? "This route changed before we saved the ending. Refresh the plan and try again."
              : errorMessageFrom(body, "Could not save that ending."),
          );
        }
        let canonical = canonicalPlanFromCompleteBody(body);
        if (!canonical) {
          const refreshed = await fetchPlanSeat(`/api/plans/${id}`, {
            cache: "no-store",
          });
          canonical = refreshed.ok
            ? canonicalPlanFromCompleteBody(await refreshed.json())
            : null;
        }
        if (
          !canonical ||
          (!canonical.ending && canonical.plan.status !== "completed")
        ) {
          throw new Error(
            "We could not confirm the saved ending.",
          );
        }
        setPlan(canonical);
        // The night really ended: every Pal on screen cheers (lib/palMoments.ts).
        announcePalMoment({ kind: "night-finished", stops: canonical.stops.length });
        // The ending really saved, so the food half of the shortlist ratio is
        // countable. It rides the SAVED selection rather than the tap, because
        // a refused save leaves the night exactly where it was. Only the hours
        // confidence travels: never the terminal, its name, or its area.
        if (endingSelection.kind === "food") {
          const confidence = endingSelection.evidenceSnapshot.confidence;
          if (isLateFoodAnalyticsConfidence(confidence)) {
            trackEvent("late_food_added", { confidence });
          }
        }
        const completionTelemetry = completionTelemetryFromBody(body);
        if (completionTelemetry) {
          trackEvent(
            "plan_completed",
            completionTelemetry.planCompletedProps,
            { deliveryToken: completionTelemetry.planCompletedToken },
          );
          trackMeaningfulCoreAction(
            "plan_completed",
            completionTelemetry.meaningfulCoreActionToken,
          );
        }
        const completed =
          body && typeof body === "object" && "completion" in body
            ? ((body as { completion?: PlanCompletionDTO }).completion ?? null)
            : null;
        if (completed) {
          setRecap(ensurePendingPlanRecap(completed, canonical.plan.title));
          // Arm the morning-after card, suppressed for THIS session so it greets
          // the next open (the morning after), not the moment the night ends.
          recordCompletedNight(
            {
              version: MORNING_REENTRY_VERSION,
              planId: id,
              title: canonical.plan.title,
              completedAt: completed.completedAt,
            },
            { suppressThisSession: true },
          );
        }
        setActivePlanEndingPreview(id, null);
      } catch (caught) {
        setEndingError(
          caught instanceof Error
            ? `${caught.message} Nothing was completed in this view.`
            : "Could not save that ending. Nothing was completed in this view.",
        );
      } finally {
        endingSavingRef.current = false;
        setEndingSaving(false);
      }
    },
    [id, plan, setPlan],
  );

  const savePrivateRecap = useCallback(async () => {
    if (!recap || recapSavingRef.current) return;
    recapSavingRef.current = true;
    setRecapSaving(true);
    setRecapMessage("");
    const account = captureProviderAccount();
    try {
      let memberToken = readMemberToken(id);
      if (!memberToken) {
        await restorePlanCapability(id);
        memberToken = readMemberToken(id);
      }
      if (!memberToken) {
        setRecapMessage(
          "Open the Plan in this browser before saving. Your recap remains private on this device.",
        );
        return;
      }
      if (!account.same()) return;
      const write = beginRecapWrite(recap);
      const response = await authedActionFetch(`/api/plans/${id}/recap`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memberToken, recap, writeId: write.writeId, known: write.known }),
      }, { requiresIdentity: true });
      const body = (await response.json().catch(() => ({}))) as {
        memory?: { id: string };
        error?: string;
        code?: string;
      };
      if (!account.same()) return;
      if (!response.ok || !body.memory) {
        throw new Error(
          response.status === 401
            ? "Sign in to move this local recap into your private Memories."
            : errorMessageFrom(body, "Could not save this private Memory."),
        );
      }
      resolvePendingPlanRecap(recap, "saved", write);
      setRecap(readPendingPlanRecap(id));
      setRecapOpen(false);
      setRecapMessage("Private Memory saved. Nothing was published.");
      trackEvent("night_memory_created", { source: "completed_plan" });
    } catch (caught) {
      setRecapMessage(
        caught instanceof Error
          ? caught.message
          : "Could not save this private Memory. Your local recap is safe.",
      );
    } finally {
      recapSavingRef.current = false;
      setRecapSaving(false);
    }
  }, [id, recap]);

  const chooseEnding = useCallback(
    (ending: RouteEndingId) => {
      if (!plan || endingSaving) return;
      setActivePlanEndingPreview(id, ending);
      setEndingError("");
      trackEvent("planned_night_action", { type: `${ending}_preview` });
    },
    [endingSaving, id, plan],
  );

  // Lightweight swipe-down-to-dismiss on the grabber (Apple sheet idiom) — kept
  // local so we don't couple to the map-only useSheetDrag host.
  const resetDrag = () => {
    dragStart.current = null;
    dragYRef.current = 0;
    setDragY(0);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    dragStart.current = e.clientY;
    dragYRef.current = 0;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (dragStart.current === null) return;
    const dy = Math.max(0, e.clientY - dragStart.current);
    dragYRef.current = dy;
    setDragY(dy);
  };
  const onPointerUp = () => {
    // Read the ref, not dragY state: a fast release can precede the state commit.
    if (dragStart.current !== null && dragYRef.current > SWIPE_DISMISS_PX)
      onCollapse();
    resetDrag();
  };
  const onPointerCancel = () => resetDrag();

  const lastTrainLeaveBy = currentTrain?.decision?.leaveByIso ?? null;
  const activeEnding = confirmedEndingForPlan(plan, chosenEnding);
  const recommendedEnding = recommendedEndingForPlan(plan, lateFood.terminals?.length ?? 0);
  const endingOptions = endingOptionsForSignals({
    lateFoodCount: lateFood.terminals?.length ?? null,
    stationName: currentTrain?.station?.name ?? null,
    leaveByIso: lastTrainLeaveBy,
    extensionCount: keepGoingExtensions.length,
  });

  const onChooseFoodEnding = (terminal: LateFoodTerminal) => {
    if (!currentStop) return;
    return completeEnding(
      "food",
      currentStop.venueId,
      foodEndingSelection(terminal),
    );
  };
  const onConfirmGetHomeEnding = () => {
    if (!currentStop) return;
    return completeEnding(
      "get_home",
      currentStop.venueId,
      getHomeEndingSelection(
        currentTrain?.station?.name ?? null,
        lastTrainLeaveBy,
      ),
    );
  };
  const onChooseKeepGoingEnding = (extension: KeepGoingExtension) => {
    if (!currentStop) return;
    setChosenExtension(extension);
    void completeEnding(
      "keep_going",
      currentStop.venueId,
      keepGoingEndingSelection(extension),
    );
  };
  const onSavePrivateRecap = () => void savePrivateRecap();

  function renderCompletedNight(
    currentStop: PlanStopDTO,
    activeEnding: CrawlEnding,
  ) {
    return (
      <>
        <NightEndingResult
          ending={activeEnding}
          currentStop={currentStop}
          chosenFood={savedEnding?.kind === "food" ? savedEnding.evidenceSnapshot : null}
          stationName={currentTrain?.station?.name ?? null}
          leaveByIso={lastTrainLeaveBy}
          keepGoingExtension={chosenExtension}
          nightArea={plan?.context?.nightArea ?? null}
        />
        {/* Rank at the moment: the night's stops one by one, under the
            ending it confirmed. Signed out, it renders nothing. */}
        <RankAfterVisitCard visits={stops} />
        {recap ? (
          <div className="nightCard__recapInvite">
            <PalCheer moment="night-finished" stops={stops.length} />
            <p className="nightCard__recapLede">
              That&rsquo;s the night. Keep it as a private Memory. The
              route and any words you add, nothing posted.
            </p>
            <div className="nightCard__recapActions">
              <button
                type="button"
                className="nightCard__endingLink"
                onClick={() => {
                  const opening = !recapOpen;
                  setRecapOpen(opening);
                  if (opening && !recapReviewed) {
                    setRecapReviewed(true);
                    trackEvent("memory_reviewed", {
                      source: "inline_recap",
                    });
                    trackMeaningfulCoreAction("memory_reviewed");
                  }
                }}
                aria-expanded={recapOpen}
              >
                <BookOpen size={16} aria-hidden="true" />{" "}
                {recapOpen ? "Hide recap" : "Review private recap"}
              </button>
              <button
                type="button"
                className="nightCard__quietButton"
                disabled={recapSaving}
                onClick={() => {
                  resolvePendingPlanRecap(recap, "discarded");
                  void discardPendingPlanRecapFromAccount(id, recap.completionId);
                  setRecap(null);
                  setRecapOpen(false);
                }}
              >
                <Trash2 size={16} aria-hidden="true" /> Discard recap
              </button>
              {/* The crafted morning-after recap page — the full memory, laid out. */}
              <Link
                className="nightCard__endingLink"
                href={`/plan/${id}/recap`}
              >
                <BookOpen size={16} aria-hidden="true" /> See the full
                recap
              </Link>
            </div>
          </div>
        ) : recapSeeding ? (
          <p className="nightCard__endingStatus" role="status">
            Pulling your private recap together…
          </p>
        ) : (
          <Link className="nightCard__endingLink" href={`/plan/${id}/recap`}>
            <BookOpen size={16} aria-hidden="true" /> See the full recap
          </Link>
        )}
        {recapOpen && recap ? (
          <PlanRecapEditor
            recap={recap}
            saving={recapSaving}
            onChange={(next) => {
              recapEditsRef.current += 1;
              setRecap(next);
              writePendingPlanRecap(next);
            }}
            onSave={onSavePrivateRecap}
          />
        ) : null}
        {recapMessage ? (
          <p className="nightCard__endingStatus" role="status">
            {recapMessage}
          </p>
        ) : null}
      </>
    );
  }

  function renderLastStop(currentStop: PlanStopDTO) {
    return (
      <div className="nightCard__ending">
        <RouteEndingCard
          className="nightCard__endingChoices"
          title="Last stop. What next?"
          description="Choose an ending to review. PUBMAXX changes nothing until you confirm."
          options={endingOptions}
          recommendedId={recommendedEnding}
          onChoose={chooseEnding}
        />
        {endingSaving ? (
          <p className="nightCard__endingStatus" role="status">
            Saving the ending…
          </p>
        ) : null}
        {endingError ? (
          <p className="nightCard__endingError" role="alert">
            {endingError}
          </p>
        ) : null}
        {chosenEnding === "food" && !activeEnding ? (
          <FoodEndingPicker
            lateFood={lateFood}
            lastStopVenueId={currentStop.venueId}
            saving={endingSaving}
            onChoose={onChooseFoodEnding}
          />
        ) : null}
        {chosenEnding === "get_home" && !activeEnding ? (
          <GetHomeEndingConfirmation
            saving={endingSaving}
            stationName={currentTrain?.station?.name ?? null}
            leaveByIso={lastTrainLeaveBy}
            venueName={currentStop.venueName}
            venueLatitude={currentCoord?.lat ?? null}
            venueLongitude={currentCoord?.lng ?? null}
            decision={currentTrain?.decision?.decision ?? null}
            onConfirm={onConfirmGetHomeEnding}
          />
        ) : null}
        {chosenEnding === "keep_going" && !activeEnding ? (
          <KeepGoingPicker
            extensions={keepGoingExtensions}
            priceContext={plan?.context ?? null}
            saving={endingSaving}
            onChoose={onChooseKeepGoingEnding}
          />
        ) : null}
        {activeEnding ? (
          renderCompletedNight(currentStop, activeEnding)
        ) : null}
      </div>
    );
  }

  function renderAwakeControls() {
    return wakeLock.supported ? (
      <>
        <button
          type="button"
          className="nightCard__awake"
          role="switch"
          aria-checked={keepAwake}
          onClick={() => setKeepAwake((value) => !value)}
        >
          <span className="nightCard__awakeLabel">
            <MonitorSmartphone size={16} aria-hidden="true" />
            Keep screen awake
          </span>
          <span
            className="nightCard__awakeState"
            data-on={keepAwake ? "" : undefined}
          >
            {keepAwake ? "On" : "Off"}
          </span>
        </button>
        {wakeLock.error ? (
          <p className="nightCard__endingStatus" role="status">
            {wakeLock.error}
          </p>
        ) : null}
      </>
    ) : null;
  }

  return (
    <section
      className="nightCard"
      aria-label="Tonight's plan"
      role="dialog"
      aria-modal="false"
      style={
        dragY
          ? ({ "--night-drag-y": `${dragY}px` } as React.CSSProperties)
          : undefined
      }
    >
      <div
        className="nightCard__grab"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        aria-hidden="true"
      >
        <span className="nightCard__grabber" />
      </div>

      <div className="nightCard__head">
        <p className="nightCard__eyebrow">
          {activeEnding ? "Night complete" : "On tonight"}
          {plan?.plan.title ? ` · ${plan.plan.title}` : ""}
        </p>
        <button
          ref={closeRef}
          type="button"
          className="nightCard__close"
          onClick={onCollapse}
          aria-label="Hide tonight's plan"
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      {currentStop ? (
        <div className="nightCard__stop">
          <span className="nightCard__marker">{cursor + 1}</span>
          <div className="nightCard__stopBody">
            <strong className="nightCard__now">{currentStop.venueName}</strong>
            {currentClosure ? <span className="nightCard__busy">{currentClosure}</span> : <NightStopSignal signal={currentSignal} />}
          </div>
          {isVerifiedClosedVenue(currentStop.venueId) ? null : <Link<string>
            href={venueMapUrl(currentStop.venueId)}
            className="nightCard__logBtn"
          >
            <PlusCircle size={16} aria-hidden="true" />
            Log this pint
          </Link>}
        </div>
      ) : routeFetchSettled ? (
        <div className="nightCard__routeEmpty" role="status">
          <EmptyState
            title="Tonight's route isn't open here yet."
            action={
              <Link prefetch={false} href={`/plan/${encodeURIComponent(id)}`}>
                View full plan
              </Link>
            }
          >
            Open the full plan to pick up where you left off.
          </EmptyState>
        </div>
      ) : (
        <p className="nightCard__loading">Loading tonight&rsquo;s route…</p>
      )}

      {currentTrain && (currentTrain.decision && lastTrainLeaveBy ? (
        <LastTrainLine decision={currentTrain.decision} stationName={currentTrain.station?.name ?? null} />
      ) : (
        <TrainFallback />
      ))}

      {nextStop ? (
        <button
          type="button"
          className="nightCard__next"
          onClick={advance}
          aria-label={`Next, ${nextStop.venueName}${
            nextClosure
              ? `, ${nextClosure}`
              : nextStopWalkMinutes !== null
                ? `, ${nextStopWalkDescription(nextStopWalkMinutes)}`
                : ""
          }. Mark here now.`}
        >
          <span className="nightCard__nextLabel">Next</span>
          <strong className="nightCard__nextName">{nextStop.venueName}</strong>
          {nextClosure ? (
            <span className="nightCard__nextWalk">{nextClosure}</span>
          ) : nextStopWalkMinutes !== null ? (
            <span className="nightCard__nextWalk">
              <Footprints size={16} aria-hidden="true" />
              {nextStopWalkDescription(nextStopWalkMinutes)}
            </span>
          ) : null}
          <span className="nightCard__nextAction">
            Here now <ChevronRight size={16} aria-hidden="true" />
          </span>
        </button>
      ) : currentStop ? (
        renderLastStop(currentStop)
      ) : null}

      {nextStop && currentStop && currentCoord && nextCoord && !nextClosure ? (
        <NightWaysThere
          legKey={legKeyFor(currentStop.venueId, nextStop.venueId)}
          from={currentCoord}
          to={nextCoord}
          departAt={entry.startTime}
        />
      ) : null}

      <SafeNightStrip planId={id} />
      <CrawlBingoCard planId={id} plan={plan} stopIndex={cursor} lastTrainVenueId={lastTrainLeaveBy ? (currentStop?.venueId ?? null) : null} />

      {renderAwakeControls()}

      {arrived.length > 0 ? (
        <div className="nightCard__crew">
          <span className="nightCard__crewCount">
            {arrived.length} arriving
          </span>
          <ul className="nightCard__crewList">
            {arrived.map((m) => (
              <li key={m.id} data-status={m.status}>
                {m.name}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/**
 * The result band `late_food_viewed` reports. The served shortlist is capped at
 * MAX_LATE_FOOD_HANDOFFS, so these are the only two answers there are.
 */
function lateFoodResultBand(count: number): LateFoodResultBand {
  return count > 0 ? "1-3" : "0";
}

/**
 * Says each outcome of a food read once to a screen reader. It stays on the page and only its words change.
 * The places are outside it, so that they are not all read out.
 */
function LateFoodStatus({ lateFood, press }: { lateFood: LateFoodRead; press: ReturnType<typeof useFocusHandoff>["press"] }) {
  const { terminals, failed, retry } = lateFood;
  return (
    <div className="nightCard__foodStatus" role="status">
      {terminals?.length
        ? <><strong>Late food nearby</strong><span className="sr-only">: {terminals.length === 1 ? "1 place" : `${terminals.length} places`}</span></>
        : terminals ? <p className="nightCard__endingHint">No late food worth pointing you to round here yet.</p>
        : failed ? <ReadUnavailable subject="late food" onRetry={(event) => press(event, retry)} />
        : <p className="nightCard__endingHint">Checking late food…</p>}
    </div>
  );
}

const CLOSING_CHECK_MS = 30_000;

function FoodEndingPicker({
  lateFood,
  lastStopVenueId,
  saving,
  onChoose,
}: {
  lateFood: LateFoodRead;
  lastStopVenueId: string;
  saving: boolean;
  onChoose: (terminal: LateFoodTerminal) => void;
}) {
  const mapHref = lateFoodNearMapUrl(lastStopVenueId);
  // The shortlist was offered. This is the denominator `late_food_added` is a
  // ratio against, so it is reported for an EMPTY list too: a night that asked
  // for food and was shown none is the finding, not the absence of an event.
  // A read that has not answered, or that failed, showed no list to count.
  const { terminals, retry } = lateFood;
  const { targetRef, press } = useFocusHandoff<HTMLDivElement>();
  const resultBand = terminals ? lateFoodResultBand(terminals.length) : undefined;
  useLoopMoment("late_food_viewed", resultBand ? `${lastStopVenueId}:${resultBand}` : null, resultBand && { resultBand });
  const now = useLiveClock(CLOSING_CHECK_MS);
  return (
    <div ref={targetRef} tabIndex={-1} className="nightCard__foodPicker" role="group" aria-label="Choose a food ending">
      <LateFoodStatus lateFood={lateFood} press={press} />
      {terminals?.length ? (
        <ul className="nightCard__foodList">
          {terminals.map((terminal) => {
            const closed = lateFoodHasClosed(terminal, now);
            return (
              <li key={terminal.id}>
                {/* A closed place keeps its row, its height and the focus, so nothing moves under a finger. */}
                <button
                  type="button"
                  className="nightCard__endingLink"
                  onClick={() => { if (!closed) onChoose(terminal); }}
                  disabled={saving}
                  aria-disabled={closed || undefined}
                  aria-label={`Confirm food ending with ${terminal.name}${closed ? ". Closed now" : ""}`}
                >
                  <span>Confirm food ending with {terminal.name}</span>
                  <small>
                    {terminal.walkingDetour.minutes === null
                      ? "distance pending"
                      : `${terminal.walkingDetour.minutes} min direct-distance estimate`}{" "}
                    · {terminal.anchor.label} {formatGbp(terminal.anchor.price)}
                  </small>
                </button>
                <small>{terminal.hours.service}</small>
                <small>{closed ? <strong>Closed now</strong> : lateFoodHoursConfidenceLabel(terminal.confidence)}</small>
              </li>
            );
          })}
        </ul>
      ) : null}
      {/* Always here with the list. If it came when a place closes, it would push the link below it down. */}
      {terminals?.length ? (
        <button type="button" className="nightCard__quietButton" onClick={(event) => press(event, retry)} disabled={saving}>
          Check late food again
        </button>
      ) : null}
      <Link<string> className="nightCard__endingLink" href={mapHref}>
        See late food near the last stop
      </Link>
      <p className="nightCard__endingFineprint">
        Opens the map on food places near your last pub.{" "}
        {terminals?.length ? "Check tonight's hours before you leave." : "Hours are not checked on that view."}
      </p>
    </div>
  );
}

function GetHomeEndingConfirmation({
  saving,
  stationName,
  leaveByIso,
  venueName,
  venueLatitude,
  venueLongitude,
  decision,
  onConfirm,
}: {
  saving: boolean;
  stationName: string | null;
  leaveByIso: string | null;
  venueName: string;
  venueLatitude: number | null;
  venueLongitude: number | null;
  decision: LastPintDecisionKind | null;
  onConfirm: () => void;
}) {
  const handoffVenue =
    venueLatitude !== null &&
    venueLongitude !== null &&
    Number.isFinite(venueLatitude) &&
    Number.isFinite(venueLongitude)
      ? {
          name: venueName,
          latitude: venueLatitude,
          longitude: venueLongitude,
          addressLine: "",
        }
      : null;

  return (
    <div className="nightCard__foodPicker" aria-label="Confirm Get home ending">
      <strong>Getting home</strong>
      <p>{getHomeEndingDescription(stationName, leaveByIso)}</p>
      {handoffVenue ? (
        <GetHomeHandoffRow venue={handoffVenue} decision={decision} />
      ) : null}
      <button
        type="button"
        className="nightCard__endingLink"
        disabled={saving}
        onClick={onConfirm}
      >
        Confirm Get home ending
      </button>
      <a
        className="nightCard__endingLink"
        href="https://tfl.gov.uk/plan-a-journey/"
        target="_blank"
        rel="noreferrer"
      >
        Open TfL journey planner
      </a>
    </div>
  );
}

function KeepGoingPicker({
  extensions,
  priceContext,
  saving,
  onChoose,
}: {
  extensions: KeepGoingExtension[];
  priceContext: PlanState["context"];
  saving: boolean;
  onChoose: (extension: KeepGoingExtension) => void;
}) {
  if (extensions.length === 0) {
    return (
      <p className="nightCard__endingHint">
        Nothing close enough to add without dragging the night out.
      </p>
    );
  }
  const usesPintPrices = priceContext == null || planUsesPintPrices(priceContext);
  return (
    <div
      className="nightCard__foodPicker"
      aria-label="Choose a Keep going extension"
    >
      <strong>One more nearby</strong>
      <ul>
        {extensions.map((extension) => (
          <li key={extension.id}>
            <button
              type="button"
              className="nightCard__endingLink"
              disabled={saving}
              onClick={() => onChoose(extension)}
              aria-label={`Confirm Keep going to ${extension.name}`}
            >
              <span>Confirm Keep going to {extension.name}</span>
              <small>
                {keepGoingDistanceDescription(extension.distanceKm)} ·{" "}
                {!usesPintPrices
                  ? "selected drink price unavailable"
                  : extension.cheapestPrice === null
                  ? "no price yet"
                  : `about ${formatGbp(extension.cheapestPrice)} a pint`}{" "}
                · hours not checked
              </small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PlanRecapEditor({
  recap,
  saving,
  onChange,
  onSave,
}: {
  recap: PendingPlanRecap;
  saving: boolean;
  onChange: (recap: PendingPlanRecap) => void;
  onSave: () => void;
}) {
  const updateStopCaption = (position: number, caption: string) => {
    onChange({
      ...recap,
      stops: recap.stops.map((stop) =>
        stop.position === position ? { ...stop, caption } : stop,
      ),
    });
  };
  return (
    <form
      className="nightCard__recap"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div>
        <strong>Private recap preview</strong>
        <p>
          Only the route and words you approve are saved. Nothing is posted as a
          Story.
        </p>
      </div>
      <label>
        <span>Name this Memory</span>
        <input
          value={recap.title}
          maxLength={120}
          required
          readOnly={saving}
          onChange={(event) =>
            onChange({ ...recap, title: event.target.value })
          }
        />
      </label>
      <ol>
        {recap.stops.map((stop) => (
          <li key={stop.venueId}>
            <strong>{stop.venueName}</strong>
            <textarea
              value={stop.caption}
              maxLength={500}
              rows={2}
              readOnly={saving}
              placeholder="Add an optional private caption"
              aria-label={`Private caption for ${stop.venueName}`}
              onChange={(event) =>
                updateStopCaption(stop.position, event.target.value)
              }
            />
          </li>
        ))}
      </ol>
      <button
        type="submit"
        className="nightCard__endingLink"
        disabled={saving || !recap.title.trim()}
      >
        {saving ? "Saving privately…" : "Save private Memory"}
      </button>
    </form>
  );
}

function NightEndingResult({
  ending,
  currentStop,
  chosenFood,
  stationName,
  leaveByIso,
  keepGoingExtension,
  nightArea,
}: {
  ending: CrawlEnding;
  currentStop: PlanStopDTO;
  /** The place in the saved ending, never a new read. */
  chosenFood: EndingSelection["evidenceSnapshot"] | null;
  stationName: string | null;
  leaveByIso: string | null;
  keepGoingExtension: KeepGoingExtension | null;
  nightArea: NightAreaSlug | null;
}) {
  const lastPubClosed = isVerifiedClosedVenue(currentStop.venueId);
  if (ending === "food") {
    const mapHref = lastPubClosed ? "/map" : lateFoodNearMapUrl(currentStop.venueId);
    return (
      <div className="nightCard__endingResult" data-ending="food">
        <strong>{chosenFood ? chosenFood.label : "Food nearby"}</strong>
        {chosenFood?.warnings?.map((hours) => <p key={hours}>{hours}</p>)}
        <Link<string> className="nightCard__endingLink" href={mapHref}>
          See late food near the last stop
        </Link>
        <p className="nightCard__endingFineprint">
          Opens the map on food places near your last pub. Kitchens can shut
          early. Check tonight&apos;s hours before you leave the last pub.
        </p>
      </div>
    );
  }

  if (ending === "keep_going") {
    return (
      <div className="nightCard__endingResult" data-ending="keep_going">
        <strong>Keep it sensible</strong>
        <p>
          {keepGoingExtension
            ? `${keepGoingExtension.name} is your next stop from ${currentStop.venueName}.`
            : `Open the map around ${currentStop.venueName} and pick somewhere close.`}{" "}
          We won&apos;t push you to drink more. This is just what&apos;s nearby.
        </p>
        <Link<string>
          className="nightCard__endingLink"
          href={!keepGoingExtension && lastPubClosed ? "/map" : venueMapUrl(keepGoingExtension?.id ?? currentStop.venueId)}
        >
          {keepGoingExtension
            ? `Open ${keepGoingExtension.name} on the map`
            : "Find nearby pubs"}
        </Link>
      </div>
    );
  }

  return (
    <div className="nightCard__endingResult" data-ending="get_home">
      <strong>Get home safe</strong>
      <p>
        {leaveByIso
          ? "Use the leave-by time above and start moving now."
          : "Check TfL or your preferred route home before leaving the group."}
        {stationName ? ` Nearest station: ${stationName}.` : ""}
      </p>
      <NightCalmLine area={nightArea} />
    </div>
  );
}

function NightStopSignal({ signal }: { signal: PlanGetInStopDTO | null }) {
  if (!signal?.busyness) return null;
  const closed = signal.busyness.isOpen === false;
  return (
    <span className="nightCard__busy">
      <span
        className="nightCard__dot"
        data-level={signal.busyness.level}
        aria-hidden="true"
      />
      {closed ? "Likely closed now" : signal.busyness.label}
    </span>
  );
}

function TrainFallback() {
  return <div className="nightCard__train">Check TfL before you head out.</div>;
}

function LastTrainLine({
  decision,
  stationName,
}: {
  decision: LastPintDecision;
  stationName: string | null;
}) {
  // Tick a live "minutes left" off the leave-by instant the last-ride feed
  // computed. Honest: we only ever show the leave-by clock the feed gave us.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const current = decisionAt(decision, new Date(now));
  const named = namedLastTrain(current);
  const leaveBy = Date.parse(current.leaveByIso ?? "");
  if (Number.isNaN(leaveBy)) return <TrainFallback />;
  const minsLeft = Math.trunc((leaveBy - now) / 60_000);
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(leaveBy));

  const urgent = minsLeft <= 20;
  return (
    <div className="nightCard__train" data-urgent={urgent ? "" : undefined}>
      <TrainFront size={16} aria-hidden="true" />
      <span>
        {leaveBy >= now ? (
          <>
            Leave by <strong>{clock}</strong>{named ? ` for ${leaveByTarget(named)}` : ""} · {minsLeft}m left
          </>
        ) : (
          <>{current.finalLeaveByIso ? "Last train window" : "Leave-by time"} has passed. Check TfL</>
        )}
        {stationName ? (
          <span className="nightCard__station"> · {stationName}</span>
        ) : null}
      </span>
    </div>
  );
}
