"use client";

import { requestCurrentPosition } from "@/lib/mapLocationExposure";
import type { Route } from "next";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, MapPinned } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePhoneLayout } from "@/lib/usePhoneLayout";

import FirstRunWelcome, { type LocateState } from "@/components/onboarding/FirstRunWelcome";
import { BudgetPanel, CompanionPanel, ResultPanel } from "@/components/onboarding/OnboardingPanels";
import StepVisual, { stepVisualLabel } from "@/components/onboarding/StepVisual";
import type { WelcomePub } from "@/lib/onboardingWelcome";
import { trackEvent } from "@/lib/analytics";
import { writePreferredCity } from "@/lib/cityPreference";
import {
  FIRST_RUN_COMPANIONS,
  claimTourPromptBudget,
  markTourSeen,
  readFirstRunCompanion,
  releaseTourPromptBudget,
  writeFirstRunCompanion,
  type FirstRunCompanion,
} from "@/lib/firstRunTour";
import {
  WIDENED_RADIUS_KM,
  pricedWithinWalk,
  rankNearMe,
  type NearMeCard,
} from "@/lib/nearMeAnswer";
import { getNightAreasForCity, tryGetNightArea } from "@/lib/nightAreas";
import { venueAreaClaim } from "@/lib/venueTruth";
import { NIGHT_PATCHES } from "@/lib/nightPatches";
import { nearReturnTo } from "@/lib/nearReturn";
import {
  markNativeFirstRunRouted,
  readNativeFirstRunPatch,
  readNativeFirstRunStep,
  rememberNativeFirstRunPatch,
  rememberNativeFirstRunStep,
} from "@/lib/nativeFirstRun";
import { isNativeApp } from "@/lib/nativePlatform";
import {
  BUDGET_CHOICES,
  ONBOARDING_STEPS,
  onboardingResult,
  onboardingPlanHref,
  readBudgetChoice,
  readOnboardingPatch,
  clearPlannerHandoff,
  writeBudgetChoice,
  writeOnboardingPatch,
  writePlannerHandoff,
  type BudgetChoiceId,
  type OnboardingOrigin,
  type OnboardingStep,
  type PlannerHandoff,
} from "@/lib/onboardingFlow";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import { readHistoryStep, useStepHistory } from "@/lib/useStepHistory";
import { loadSlimVenuesForCityResult, type SlimVenueLoadResult } from "@/lib/venuesSlim";
import { readPlanningIntent } from "@/lib/planningIntent";
import { acceptNearVenue, VENUE_ACCEPTANCE_STORAGE_ERROR } from "@/lib/venueAcceptance";

type Answer =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "unavailable" }
  | { status: "ready"; cards: NearMeCard[]; widened: boolean; walkPrices: number[] };

// The same read /near makes: a coarse fix, a short wait, a recent one is fine.
const GEO_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: 7000,
  maximumAge: 60_000,
};

/**
 * The shared planner generates from this handoff instead of displaying the
 * map's unrelated default crawl. A document load carries its query on mount.
 * The current choice supplies the link when session storage refuses a write.
 */
function openPlannerDocument(handoff: PlannerHandoff): void {
  const href = onboardingPlanHref(handoff);
  clearPlannerHandoff();
  window.location.assign(new URL(href, window.location.origin).href);
}

function patchOrigin(id: string | null): OnboardingOrigin | null {
  const patch = NIGHT_PATCHES.find((candidate) => candidate.id === id);
  if (patch) return { kind: "patch", ...patch };
  const area = id?.startsWith("area:") ? tryGetNightArea(id.slice(5)) : null;
  return area ? { kind: "location", ...area.centre } : null;
}

/** The pinned action bar's one primary, named for the step it advances. */
function primaryActionLabel(step: OnboardingStep, answer: Answer, hasBest: boolean): string {
  if (step === "budget") return "Continue";
  if (step === "companion") return "Plan my night";
  if (answer.status === "loading") return "Loading prices…";
  if (answer.status === "unavailable") return "Try again";
  if (answer.status === "empty" || !hasBest) return "Choose an area";
  return "Keep this pub";
}

function finishJourney(): void {
  if (isNativeApp()) markNativeFirstRunRouted();
  markTourSeen();
  releaseTourPromptBudget();
}

/** The planner and map area a point sits in. A name only, never the point. */
function nightAreaFor({ lat, lng }: { lat: number; lng: number }) {
  return tryGetNightArea(venueAreaClaim({ latitude: lat, longitude: lng }, getNightAreasForCity("london")).area?.slug)?.slug;
}

export default function FirstRunOnboarding({
  pub,
  skipHref,
  openPlanner = openPlannerDocument,
}: {
  /** The welcome card's pub, or null when the data lists no pint there. */
  pub: WelcomePub | null;
  /** Where Skip lands: where the reader was going before the journey. */
  skipHref: Route;
  /** How "Plan my night" reaches the planner. Tests replace the page load. */
  openPlanner?: (handoff: PlannerHandoff) => void;
}) {
  const router = useRouter();
  const phone = usePhoneLayout();
  // A reload lands on the step the reader was on. The answer screen is rebuilt
  // from a read that is gone, so a reload there goes back to the question.
  const [step, setStep] = useState<OnboardingStep>(() => {
    const pending = isNativeApp() ? readNativeFirstRunStep() : null;
    const recorded = readHistoryStep(ONBOARDING_STEPS)
      ?? ONBOARDING_STEPS.find((candidate) => candidate === pending);
    return recorded === "result" ? "location" : (recorded ?? "london");
  });
  const [companion, setCompanion] = useState<FirstRunCompanion>("robin");
  const [budget, setBudget] = useState<BudgetChoiceId | null>(null);
  const [locateState, setLocateState] = useState<LocateState>("idle");
  const [keepError, setKeepError] = useState("");
  // A reload or a native relaunch keeps the patch the reader chose, so the
  // planner still opens on it.
  const [origin, setOrigin] = useState<OnboardingOrigin | null>(() => {
    if (readHistoryStep(ONBOARDING_STEPS)) return patchOrigin(readOnboardingPatch());
    return isNativeApp() ? patchOrigin(readNativeFirstRunPatch()) : null;
  });
  const [answer, setAnswer] = useState<Answer>({ status: "loading" });
  // A reader who taps a patch twice, picks a patch while the location prompt is
  // open, or backs out mid-read, must not see the older answer land over the
  // newer one.
  const answerGeneration = useRef(0);

  useEffect(() => {
    claimTourPromptBudget();
    const remembered = readFirstRunCompanion();
    if (remembered) void Promise.resolve().then(() => setCompanion(remembered));
    const rememberedBudget = readBudgetChoice();
    if (rememberedBudget) void Promise.resolve().then(() => setBudget(rememberedBudget));
    const releaseBudget = () => releaseTourPromptBudget();
    window.addEventListener("pagehide", releaseBudget);
    return () => {
      window.removeEventListener("pagehide", releaseBudget);
      releaseBudget();
    };
  }, []);

  // An account made from here ends the journey, so the shell never reopens it.
  const { user, loading: authLoading } = useAuth();
  const metAsGuest = useRef(false);
  useEffect(() => {
    if (authLoading) return;
    if (!user) metAsGuest.current = true;
    else if (metAsGuest.current) finishJourney();
  }, [authLoading, user]);

  const panel = useRef<HTMLDivElement>(null);
  const previousStep = useRef(step);
  useEffect(() => {
    window.scrollTo(0, 0);
    rememberNativeFirstRunStep(step);
    // The footer reuses one button for each step. A second Enter must not
    // activate the new action before the visitor hears the question.
    if (previousStep.current === step) return;
    previousStep.current = step;
    const heading = panel.current?.querySelector("h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, [step]);

  const selectedCompanion = useMemo(
    () => FIRST_RUN_COMPANIONS.find((choice) => choice.id === companion) ?? null,
    [companion],
  );
  const appearance = useMemo(
    () => ({
      ...DEFAULT_PAL_DRAFT.appearance,
      species: companion ?? DEFAULT_PAL_DRAFT.appearance.species,
    }),
    [companion],
  );
  const budgetChoice = BUDGET_CHOICES.find((choice) => choice.id === budget) ?? null;
  const result = useMemo(
    () =>
      answer.status === "ready"
        ? onboardingResult(answer.cards, budget, answer.widened, answer.walkPrices)
        : null,
    [answer, budget],
  );

  function chooseBudget(choice: BudgetChoiceId) {
    setBudget(choice);
    writeBudgetChoice(choice);
  }

  function chooseCompanion(choice: FirstRunCompanion) {
    setCompanion(choice);
    writeFirstRunCompanion(choice);
  }

  // Any newer answer, or a step away from the location screen, makes a pending
  // fix or venue read stale, and a prompt left open no longer holds the button.
  const beginAnswer = useCallback(() => {
    setLocateState((state) => (state === "requesting" ? "idle" : state));
    return ++answerGeneration.current;
  }, []);

  // Rank the priced pubs around `from` and move to the result. A read we could
  // not run is not an empty area: it is its own answer, with a retry.
  const readAnswer = useCallback(async (from: OnboardingOrigin) => {
    const generation = beginAnswer();
    const locatedArea = from.kind === "location"
      ? venueAreaClaim({ latitude: from.lat, longitude: from.lng }, getNightAreasForCity("london")).area
      : null;
    setOrigin(from);
    const areaId = from.kind === "patch" ? from.id : locatedArea ? `area:${locatedArea.slug}` : null;
    writeOnboardingPatch(areaId);
    rememberNativeFirstRunPatch(areaId);
    setAnswer({ status: "loading" });
    setStep("result");
    let read: SlimVenueLoadResult;
    try {
      read = await loadSlimVenuesForCityResult("london");
    } catch {
      read = { rows: [], status: "unavailable" };
    }
    if (generation !== answerGeneration.current) return;
    if (read.status === "unavailable") {
      setAnswer({ status: "unavailable" });
      return;
    }
    const { rows } = read;
    const ranked = rankNearMe(from.lat, from.lng, rows);
    // The ranker falls back to the nearest priced pubs however far they are,
    // so a fix in Manchester would be answered with London. Past the widened
    // ring nothing is near the reader.
    const inReach = ranked.cards.some(
      (card) => card.distanceKm !== undefined && card.distanceKm <= WIDENED_RADIUS_KM,
    );
    if (!inReach) {
      if (from.kind === "location") {
        // Located fine, nothing priced in range: say so and offer the patches.
        setLocateState("outside");
        setStep("location");
        return;
      }
      setAnswer({ status: "empty" });
      return;
    }
    setAnswer({
      status: "ready",
      cards: ranked.cards,
      widened: ranked.scope === "widened",
      walkPrices: pricedWithinWalk(from.lat, from.lng, rows),
    });
  }, [beginAnswer]);

  // Coming back to the result shows the answer this visit holds. With none
  // (a reload, or a read dropped on the way back) the reader is asked again.
  const resultStep: OnboardingStep = answer.status === "loading" ? "location" : "result";

  // Browser Back and Forward walk the steps the reader has seen. Leaving a
  // step drops any read still in flight.
  const stepHistory = useStepHistory(
    step,
    (next) => {
      beginAnswer();
      setStep(next === "result" ? resultStep : next);
    },
    { steps: ONBOARDING_STEPS, first: "london" },
  );

  // The area sheet opens with the prompt, so a refusal or a slow fix leaves
  // the reader on the list they can pick from.
  function locate() {
    writePreferredCity("london");
    setStep("location");
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocateState("unavailable");
      return;
    }
    const generation = beginAnswer();
    setLocateState("requesting");
    requestCurrentPosition(
      (position) => {
        if (generation !== answerGeneration.current) return;
        setLocateState("idle");
        void readAnswer({
          kind: "location",
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        });
      },
      (error) => {
        if (generation !== answerGeneration.current) return;
        setLocateState(error.code === error.PERMISSION_DENIED ? "denied" : "unavailable");
      },
      GEO_OPTIONS,
    );
  }

  function openAreas() {
    writePreferredCity("london");
    setLocateState("idle");
    setStep("location");
  }

  function pickPatch(id: string) {
    const patch = patchOrigin(id);
    if (patch) void readAnswer(patch);
  }

  function skipOnboarding() {
    finishJourney();
    trackEvent("tour_complete", { completed: false });
    stepHistory.leave(() => router.replace<string>(skipHref));
  }

  function startPlan() {
    if (!companion) return;
    const locatedArea = origin?.kind === "location" ? nightAreaFor(origin) : undefined;
    if (origin?.kind === "location" && !locatedArea) {
      setLocateState("idle");
      setStep("location");
      return;
    }
    writePreferredCity("london");
    if (step === "companion") writeFirstRunCompanion(companion);
    // Onboarding and push never overlap. The route generator is the first
    // action allowed to arm the native permission explainer.
    finishJourney();
    trackEvent("tour_complete", { completed: true });
    // The planner opens on the patch and budget the reader just gave.
    const handoff: PlannerHandoff = {
      patch: origin?.kind === "patch" ? { lat: origin.lat, lng: origin.lng } : null,
      budget,
      ...(origin?.kind === "location" ? {
        nightArea: locatedArea,
      } : {}),
    };
    writePlannerHandoff(handoff);
    stepHistory.leave(() => openPlanner(handoff));
  }

  function keepFirstPub() {
    const pub = result?.best;
    if (!pub) return;
    const existing = readPlanningIntent({ cleanupInvalid: false });
    if (existing && existing.acceptedVenueId !== pub.id) {
      setKeepError("You already kept a pub. Open the walking plan to choose between your existing plan and this area.");
      return;
    }
    const accepted = acceptNearVenue({
      venueId: pub.id,
      area: origin?.kind === "patch" ? { kind: "night-patch", id: origin.id } : null,
      startsAt: null,
      observedAt: null,
      fallbackCityId: "london",
    });
    if (!accepted.accepted) {
      setKeepError(VENUE_ACCEPTANCE_STORAGE_ERROR);
      return;
    }
    finishJourney();
    stepHistory.leave(() => router.push<string>(accepted.href));
  }

  function exploreMap() {
    const area = origin ? nightAreaFor(origin) : undefined;
    finishJourney();
    trackEvent("tour_complete", { completed: true });
    stepHistory.leave(() => router.push<string>(area ? `/map?to=${area}` : "/map"));
  }

  const areaLabel =
    origin?.kind === "patch" ? `around ${origin.label}` : "near you";

  function changeArea() {
    beginAnswer();
    openAreas();
  }

  function closeAreas() {
    beginAnswer();
    setStep("london");
  }

  function advance() {
    if (step === "budget") setStep(resultStep);
    else if (step === "companion") startPlan();
    else if (answer.status === "unavailable") {
      if (origin) void readAnswer(origin);
      else changeArea();
    } else if (answer.status === "empty" || !result?.best) changeArea();
    else keepFirstPub();
  }

  const joinHref: Route | null = authLoading || user
    ? null
    : `/login?${new URLSearchParams({ mode: "signup", from: nearReturnTo(origin?.kind === "patch" ? origin.id : null) })}`;

  if (step === "london" || step === "location") {
    return (
      <FirstRunWelcome
        areasOpen={step === "location"}
        locateState={locateState}
        pub={pub}
        joinHref={joinHref}
        onLocate={locate}
        onOpenAreas={openAreas}
        onCloseAreas={closeAreas}
        onPickPatch={pickPatch}
        onSkip={skipOnboarding}
      />
    );
  }

  const primaryLabel = primaryActionLabel(step, answer, Boolean(result?.best));
  const primaryDisabled = (step === "budget" && !budget) || (step === "result" && answer.status === "loading");
  const canExplore = step === "result" && answer.status === "ready" && Boolean(result?.best);

  return (
    <main
      id="main"
      className="firstRunOnboarding"
      data-stage={step}
    >
      <header className="firstRunTopbar">
        <div className="firstRunBrand" role="img" aria-label="PUBMAXX">
          <Image src="/brand/icon.svg" alt="" width={30} height={30} priority />
          <span>PUBMAXX</span>
        </div>
        <button type="button" className="firstRunSkip pressable" onClick={skipOnboarding}>
          Skip
        </button>
      </header>

      <div className="firstRunStage" key={step}>
        <section className="firstRunVisual" aria-label={stepVisualLabel(step)}>
          <StepVisual
            step={step}
            phone={phone}
            best={result?.best ?? null}
            appearance={appearance}
            companion={selectedCompanion}
            budget={budgetChoice}
          />
        </section>

        <section className="firstRunPanel" aria-live="polite" aria-busy={step === "result" && answer.status === "loading"}>
          <div className="firstRunPanelInner" ref={panel}>
            {step === "budget" ? (
              <BudgetPanel
                budget={budget}
                onChoose={chooseBudget}
              />
            ) : null}

            {step === "result" ? (
              <ResultPanel
                status={answer.status}
                result={result}
                areaLabel={areaLabel}
                budgetLabel={budgetChoice?.ceiling ? budgetChoice.label : null}
                onChangeBudget={() => setStep("budget")}
                onChangeArea={changeArea}
                onChoosePal={() => setStep("companion")}
                onExtendWalk={startPlan}
                joinHref={joinHref}
                keepError={keepError}
              />
            ) : null}

            {step === "companion" ? (
              <CompanionPanel companion={companion} phone={phone} onChoose={chooseCompanion} />
            ) : null}
          </div>
        </section>
      </div>
      <footer className="firstRunActions" aria-label="Onboarding actions">
        <div className={`firstRunActionsInner${step === "result" && !canExplore ? " firstRunActionsSingle" : ""}`}>
          {step !== "result" ? (
            <button type="button" className="firstRunBack pressable" onClick={() => {
              beginAnswer();
              setStep(resultStep);
            }}>
              <ArrowLeft size={16} aria-hidden="true" /> Back
            </button>
          ) : canExplore ? (
            <button type="button" className="firstRunBack pressable" onClick={exploreMap}>
              <MapPinned size={16} aria-hidden="true" /> Explore the map
            </button>
          ) : null}
          <button type="button" className="firstRunPrimary pressable" disabled={primaryDisabled} onClick={advance}>
            {primaryLabel}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </footer>
    </main>
  );
}
