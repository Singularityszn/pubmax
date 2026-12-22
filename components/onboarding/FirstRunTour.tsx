"use client";
import { mapFirstVisitPromptsSuppressed, subscribeMapFirstVisitArrival } from "@/lib/mapFirstVisitArrivalGate";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { usePathname } from "next/navigation";

import {
  clearFirstRunTourRequest,
  firstRunTourRequested,
  subscribeFirstRunTourRequest,
} from "@/lib/firstRunTourRequest";
import {
  claimTourPromptBudget,
  getTourSeenServerSnapshot,
  getTourSeenSnapshot,
  isTourEligiblePathname,
  markTourSeen,
  shouldShowFirstRunTour,
  subscribeTour,
  tourHasPromptBudget,
} from "@/lib/firstRunTour";
import {
  restoredSessionHasExplicitIntent,
  searchHasExplicitMapIntent,
} from "@/lib/explicitMapIntent";
import {
  ORIENTATION_LEGEND_TITLE,
  orientationLegendRows,
} from "@/lib/mapPriceLegend";
import { isNativeApp } from "@/lib/nativePlatform";
import { readMapSurfaceHistory } from "@/lib/mapSurfaceHistory";
import { readMobileMapSession } from "@/lib/mobileShell";
import { getCity } from "@/lib/cities";
import { trackEvent } from "@/lib/analytics";
import { subscribePromptBudget } from "@/lib/promptBudget";
import "./firstRunTour.css";
import { prefersReducedMotion } from "@/lib/reducedMotion";
import { isMobileViewport, usePhoneLayout } from "@/lib/usePhoneLayout";

/** Fallback finalize delay so we unmount even if animationend never fires. */
const EXIT_MS = 260;

type TourStep = {
  eyebrow: string;
  title: string;
  body: string;
  phoneBody: string;
  legend?: true;
};

const STEPS: readonly TourStep[] = [
  {
    eyebrow: "The map",
    title: ORIENTATION_LEGEND_TITLE,
    body: "Pin colour is the pint price band. Grey means there is no pint price on the map yet.",
    phoneBody: "Tap a pin for details or a circle to zoom in.",
    legend: true,
  },
  {
    eyebrow: "Log a pint",
    title: "Paid for a pint? Log it",
    body: "Open a pub and log what you paid. A bill that matches your price puts a mark on the pin. At a pub with no other price, yours goes on the map.",
    phoneBody: "Open the pub and tap “Log what you paid”. If it’s the first price for that pub, it goes on the map.",
  },
  {
    eyebrow: "Been here",
    title: "Tick off your pubs",
    body: "Open a pub and save it to Been here. No dates, just the pubs. Signed in, the list shows on your profile.",
    phoneBody: "Tap the heart on a pub to mark it as Been here. Sign in to see the list on your profile.",
  },
  {
    eyebrow: "Plan",
    title: "One link for your mates",
    body: "Plan a crawl on listed prices and send one link to the group chat. Nobody needs an account to open it.",
    phoneBody: "Tap “Add to plan” on your first pub. Add the next stop and share one link in the group chat.",
  },
];

const LAST_STEP = STEPS.length - 1;

export default function FirstRunTour(): React.JSX.Element | null {
  const pathname = usePathname() ?? "";
  const phone = usePhoneLayout();
  const legendRows = orientationLegendRows({ city: getCity(pathname.split("/")[2]).id });
  const seen = useSyncExternalStore(
    subscribeTour,
    getTourSeenSnapshot,
    getTourSeenServerSnapshot,
  );
  const requested = useSyncExternalStore(subscribeFirstRunTourRequest, firstRunTourRequested, () => false);
  const hasPromptBudget = useSyncExternalStore(
    subscribePromptBudget,
    tourHasPromptBudget,
    () => false,
  );

  // Mount guard: first client render returns null (matching the SSR "seen"
  // snapshot) so there is never a hydration mismatch.
  const [mounted, setMounted] = useState(false);
  // §4.7: freeze whether THIS arrival is an explicit/restored Map intent, so a
  // deep link suppresses the tour before the selected sheet mounts. Frozen at
  // mount. A phone sheet can already be open with an unchanged URL.
  // The automatic area picker holds its own prompt budget until it closes.
  const [explicitIntent] = useState(() => {
    if (typeof window === "undefined") return false;
    const surface = readMapSurfaceHistory(window.history.state)?.at(-1)?.id;
    // A pin preview stays on the map without adding a history entry.
    const phoneBusy = isMobileViewport() && (
      (Boolean(surface) && surface !== "choose-area") || Boolean(document.querySelector("[data-map-pin-preview]"))
    );
    return (
      surface === "venue-list" ||
      phoneBusy ||
      searchHasExplicitMapIntent(window.location.search) ||
      restoredSessionHasExplicitIntent(readMobileMapSession())
    );
  });

  // Flip the mount gate from an async microtask (never the sync effect body) per
  // react-hooks/set-state-in-effect — the repo convention (see app/feed/page.tsx).
  useEffect(() => {
    void Promise.resolve().then(() => setMounted(true));
  }, []);

  // Map-only, one-time gate (see lib/firstRunTour.ts) — AND the shared
  // one-prompt-per-session budget: don't open if a sibling surface (A2HS /
  // identity / push) already holds it. See docs/PROMPT_ORCHESTRATION.md.
  const fairSuppressed = useSyncExternalStore(subscribeMapFirstVisitArrival, mapFirstVisitPromptsSuppressed, () => false);
  const firstRun = !fairSuppressed &&
    shouldShowFirstRunTour({ mounted, seen, pathname, explicitIntent, isNativeShell: isNativeApp() }) &&
    hasPromptBudget;
  // A phone opens on the map itself: the price key and these tips wait in the
  // map's Key until the reader asks. The first run still counts as seen, so
  // the prompts that wait for it behave as if the reader chose Explore map.
  const interrupt = firstRun && !phone;
  const onMap = isTourEligiblePathname(pathname);
  const active = mounted && onMap && (requested || interrupt);

  useEffect(() => {
    if (requested && !onMap) clearFirstRunTourRequest();
  }, [requested, onMap]);

  // Claim the shared budget at the moment the tour actually interrupts, so an
  // eligible-but-hidden tour never starves a sibling. Idempotent for the tour.
  useEffect(() => {
    if (interrupt && !requested) claimTourPromptBudget();
  }, [interrupt, requested]);
  useEffect(() => {
    if (firstRun && phone && !requested) markTourSeen();
  }, [firstRun, phone, requested]);

  if (!active) return null;
  return <TourDialog phone={phone} legendRows={legendRows} />;
}

function TourDialog({ phone, legendRows }: {
  phone: boolean;
  legendRows: ReturnType<typeof orientationLegendRows>;
}): React.JSX.Element {
  const [closing, setClosing] = useState(false);
  const [step, setStep] = useState(0);
  // 1 = forward, -1 = back. Picks the slide direction in firstRunTour.css.
  const [dir, setDir] = useState<1 | -1>(1);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const finalizedRef = useRef(false);
  const swipeStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  // Dismiss → play exit, then persist. Idempotent via finalizedRef, with a
  // timer fallback so reduced-motion (no animationend) still finalizes.
  // `completed` distinguishes finishing the last step (Got it) from an early
  // skip/close/backdrop/Esc dismissal, for the tour_complete event.
  const dismiss = useCallback((completed: boolean = false) => {
    if (finalizedRef.current) return;
    setClosing(true);
    const finalize = () => {
      if (finalizedRef.current) return;
      finalizedRef.current = true;
      trackEvent("tour_complete", { completed });
      markTourSeen();
      clearFirstRunTourRequest();
    };
    window.setTimeout(finalize, prefersReducedMotion() ? 0 : EXIT_MS);
  }, []);

  const goNext = useCallback(() => {
    if (step >= LAST_STEP) {
      dismiss(true);
      return;
    }
    setDir(1);
    setStep(step + 1);
  }, [step, dismiss, setDir, setStep]);

  const goBack = useCallback(() => {
    if (step <= 0) return;
    setDir(-1);
    setStep(step - 1);
  }, [step, setDir, setStep]);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (
      !e.isPrimary ||
      (e.target instanceof Element && e.target.closest("button, a, input, select, textarea"))
    ) {
      swipeStartRef.current = null;
      return;
    }
    swipeStartRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || start.pointerId !== e.pointerId) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) < 42 || Math.abs(dx) <= Math.abs(dy)) return;
    if (dx < 0 && step < LAST_STEP) goNext();
    if (dx > 0 && step > 0) goBack();
  }, [goBack, goNext, step]);

  // Focus the card so the first Tab lands inside and a screen reader announces
  // the dialog, and restore focus on close. The pre-open focus is read in the
  // frame, after a sheet that opened the tips has returned focus to its door.
  useEffect(() => {
    let restore: HTMLElement | null = null;
    const id = window.requestAnimationFrame(() => {
      if (document.activeElement instanceof HTMLElement) restore = document.activeElement;
      cardRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(id);
      if (restore?.isConnected) restore.focus();
    };
  }, []);

  // Esc closes, the arrow keys move between steps, Tab is trapped in the card.
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        dismiss(false);
        return;
      }
      if (e.key === "ArrowRight" && step < LAST_STEP) {
        e.preventDefault();
        goNext();
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        goBack();
        return;
      }
      if (e.key !== "Tab") return;
      const card = cardRef.current;
      if (!card) return;
      const focusables = card.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const activeEl = document.activeElement;
      if (e.shiftKey) {
        if (activeEl === first || activeEl === card) {
          e.preventDefault();
          last.focus();
        }
      } else if (activeEl === last) {
        e.preventDefault();
        first.focus();
      }
    },
    [dismiss, goBack, goNext, step],
  );

  const titleId = useId();
  const bodyId = useId();

  const current = STEPS[step]!;
  const isLast = step === LAST_STEP;

  return (
    <div
      className={`tourScrim${closing ? " isClosing" : ""}`}
      // Backdrop click (only on the scrim itself, not the card) dismisses.
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) dismiss(false);
      }}
      onKeyDown={onKeyDown}
    >
      <div
        ref={cardRef}
        className="tourCard"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { swipeStartRef.current = null; }}
      >
        <button
          type="button"
          className="tourClose pressable"
          onClick={() => dismiss(false)}
          aria-label="Skip the tour"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M4 4l8 8M12 4l-8 8"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </button>

        {/* The live region stays mounted so a screen reader hears each new
            step; the keyed child remounts to replay the step slide. */}
        <div aria-live="polite" role="group" aria-labelledby={titleId} tabIndex={phone ? 0 : undefined}>
          <div className="tourStep" key={step} data-dir={dir}>
            <p className="tourEyebrow">{current.eyebrow}</p>
            <h2 id={titleId} className="tourTitle">
              {current.title}
            </h2>
            <p id={bodyId} className="tourBody">
              {phone ? current.phoneBody : current.body}
            </p>
            {current.legend ? (
              <ul className="tourLegend" aria-label="Pint price colours">
                {legendRows.map((row) => (
                  <li key={row.tone} className="tourLegendRow">
                    {phone
                      ? <span className={`tourPriceKey ${row.tone}`} aria-hidden="true">{row.symbol}</span>
                      : <i className={`mapPriceDot ${row.tone}`} aria-hidden="true" />}
                    <span>{row.label}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>

        <div
          className="tourDots"
          role="group"
          aria-label={`Tour progress, step ${step + 1} of ${STEPS.length}`}
        >
          {STEPS.map((s, i) => (
            <button
              key={s.eyebrow}
              type="button"
              className={`tourDot${i === step ? " isActive" : ""}`}
              aria-label={`Go to step ${i + 1}: ${s.eyebrow}`}
              aria-current={i === step ? "step" : undefined}
              onClick={() => {
                setDir(i >= step ? 1 : -1);
                setStep(i);
              }}
            />
          ))}
        </div>

        <div className="tourActions" data-first={step === 0}>
          {step === 0 ? (
            <button
              type="button"
              className="tourSkip pressable"
              onClick={() => dismiss(false)}
            >
              {phone ? "Explore map" : "Skip"}
            </button>
          ) : (
            <button type="button" className="tourSkip pressable" onClick={goBack}>
              Back
            </button>
          )}
          <button type="button" className="tourNext pressable" onClick={goNext}>
            {isLast ? "Got it" : phone && step === 0 ? "More tips" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
