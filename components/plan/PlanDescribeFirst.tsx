"use client";

import { requestCurrentPosition } from "@/lib/mapLocationExposure";
import { ChevronDown, LocateFixed, MapPin } from "lucide-react";
import { KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { Chip } from "@/components/ui/chip";
import Screen from "@/components/ui/screen";
import WantedPlanChips from "@/components/wanted/WantedPlanChips";
import { trackEvent } from "@/lib/analytics";
import { CULTURE_CRAWL_CHIPS } from "@/lib/cultureCrawl";
import { DESCRIBE_FIRST_CHIPS } from "@/lib/describeFirstChips";
import { DRY_ROUND_LABEL, DRY_ROUND_NOTE, dryRoundFromSearch, dryRoundQuery } from "@/lib/dryRound";
import { tryGetNightArea, type NightArea } from "@/lib/nightAreas";
import { readRememberedArea } from "@/lib/nightPatches";
import { NEAR_ME_LOCATION_OPTIONS, nearMeLocationFailure } from "@/lib/nearMeLocation";
import {
  PLAN_BUDGET_CRAWL_LABEL,
  PLAN_BUDGET_CRAWL_NOTE,
  planBudgetCrawlQuery,
} from "@/lib/planBudgetCrawl";
import {
  PLAN_FIELD_LABEL,
  PLAN_HEADING,
  PLAN_STEP_BY_STEP_LABEL,
  PLAN_SUBMIT_LABEL,
} from "@/lib/planCopy";
import {
  locatedOneTapArea,
  oneTapLabel,
  oneTapMessage,
  oneTapQuery,
  rememberedOneTapArea,
} from "@/lib/planOneTap";
import { normalizePlanStopCount, resolvePlanStopCountIntent, type PlanStopCount, type PlanStopCountSource } from "@/lib/planStopCount";
import PlanStopCountPicker from "@/components/plan/PlanStopCountPicker";
import { PLAN_EARLY_BUSY_ID, PLAN_EARLY_FAILED_ID, PLAN_EARLY_SUBMIT_SCRIPT, takePlanEarlySubmit } from "@/components/plan/planEarlyChoice";

export { DESCRIBE_FIRST_CHIPS };

/**
 * The priced starter in suggestions (lib/planStarter.ts). The server renders
 * `route` so its display logic stays out of the client script.
 */
export type PlanEntryStarter = {
  /** The words the route answers. Plan it on an empty field plans them. */
  ask: string;
  route: ReactNode;
};

/**
 * THREE EXAMPLES, NOT ELEVEN. The field is the way in; examples only show what
 * to type. Two pub nights and one Culture Crawl, in one row, all from the closed
 * sets (the full lists still serve `?occasion=` links and Tonight).
 */
const DESCRIBE_FIRST_SHOWN_EXAMPLES: readonly { key: string; label: string; query: string; picture: string; culture: boolean }[] = [
  ...DESCRIBE_FIRST_CHIPS.slice(0, 2).map((query, index) => ({ key: query, label: query, query, picture: index === 0 ? "🌿" : "🍺", culture: false })),
  ...CULTURE_CRAWL_CHIPS.slice(0, 1).map((chip) => ({ key: chip.id, label: chip.label, query: chip.query, picture: "🎨", culture: true })),
];

// The remembered area is read from this device's storage, which the server
// cannot see: the server and the hydrating render answer "near me", and the
// remembered area's name takes over once mounted. A slug is the snapshot so
// the store never answers a fresh object on every read.
const noSubscription = () => () => {};
function readRememberedOneTapSlug(): string {
  return rememberedOneTapArea(readRememberedArea())?.slug ?? "";
}
const serverRememberedOneTapSlug = () => "";

export default function PlanDescribeFirst({
  onSubmit,
  onGuideMeInstead,
  onMakeOwnCrawl,
  onQueryChange,
  onPrefillQueryChange,
  initialQuery = "",
  initialStopCount,
  initialStopCountSource,
  onStopCountChange,
  starter = null,
  ready = true,
}: {
  onSubmit: (query: string, stopCount?: PlanStopCount) => void;
  /** The guide takes the count this form holds when the reader chose it or their words named it. */
  onGuideMeInstead: (stopCount?: PlanStopCount) => void;
  onMakeOwnCrawl?: () => void;
  onQueryChange?: (query: string) => void;
  /** External handoffs only: URL or Ask prefills while the field stays untouched. */
  onPrefillQueryChange?: (query: string) => void;
  /** Prefill from a confirmed Night OS Ask draft_plan proposal. */
  initialQuery?: string;
  initialStopCount?: PlanStopCount;
  initialStopCountSource?: PlanStopCountSource;
  onStopCountChange?: (count: PlanStopCount) => void;
  starter?: PlanEntryStarter | null;
  /**
   * False until PlanComposer hydrates. Early words survive only when the same
   * field stays mounted, so recovery must keep this field hidden until then.
   * While false, only Plan it takes a tap: it is held and sent once the form is live.
   */
  ready?: boolean;
}) {
  const [query, setQuery] = useState(initialQuery.slice(0, 500));
  const [localStopCount, setLocalStopCount] = useState<PlanStopCount>(normalizePlanStopCount(initialStopCount));
  // The prefill arrives AFTER mount: the composer reads the URL in an effect,
  // so an `?occasion=` deep link would otherwise land on an empty field and
  // read as a broken destination. Adopt a later prefill only while the field is
  // untouched, never over something the visitor typed.
  const [touched, setTouched] = useState(false);
  const [localStopCountTouched, setLocalStopCountTouched] = useState(false);
  const stopCountTouched = localStopCountTouched || initialStopCountSource === "picker" || initialStopCountSource === "route-edit";
  const requestedIntent = resolvePlanStopCountIntent(query, initialStopCount, initialStopCountSource);
  const stopCount = stopCountTouched
    ? onStopCountChange ? initialStopCount ?? localStopCount : localStopCount
    : normalizePlanStopCount(requestedIntent.stopCount);
  const appliedPrefill = useRef(initialQuery);
  const reportedPrefill = useRef<string | null>(null);
  const queryInput = useRef<HTMLInputElement>(null);
  // Set when Plan it is tapped on an empty field, so the field says what it
  // needs instead of only taking the caret.
  const [emptyAsk, setEmptyAsk] = useState(false);
  const rememberedArea = tryGetNightArea(
    useSyncExternalStore(noSubscription, readRememberedOneTapSlug, serverRememberedOneTapSlug),
  );
  const [locating, setLocating] = useState(false);
  const [oneTapNote, setOneTapNote] = useState("");
  // The £20 crawl is a budget OPTION, not an example: it rides on whatever is
  // asked next, as words the generator already reads (lib/planBudgetCrawl.ts).
  const [budgetCrawl, setBudgetCrawl] = useState(false);
  // The Dry round is the second OPTION, words the generator reads the same way
  // (lib/dryRound.ts): only pubs that list an alcohol-free price.
  const [dryRound, setDryRound] = useState(false);
  const dryRoundTouched = useRef(false);
  const withOptions = (ask: string) => {
    const dry = dryRound ? dryRoundQuery(ask) : ask;
    return budgetCrawl ? planBudgetCrawlQuery(dry) : dry;
  };
  // Tonight's Dry round door opens /plan?dry=1. The server knows no address,
  // so the chip paints off and turns on once the browser holds the address.
  // A layout effect, because on a client navigation the router has written
  // the new address by then, and a render-phase read would still see the page
  // the reader came from. The reader's own tap always wins.
  useLayoutEffect(() => {
    if (dryRoundTouched.current || !dryRoundFromSearch(window.location.search)) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled && !dryRoundTouched.current) setDryRound(true);
    });
    return () => { cancelled = true; };
  }, []);
  const onQueryChangeRef = useRef(onQueryChange);
  const onPrefillQueryChangeRef = useRef(onPrefillQueryChange);
  useEffect(() => {
    onQueryChangeRef.current = onQueryChange;
  }, [onQueryChange]);
  useEffect(() => {
    onPrefillQueryChangeRef.current = onPrefillQueryChange;
  }, [onPrefillQueryChange]);
  // Words typed into the painted field before hydration differ from the value
  // React painted. Adopt them before the live render writes its own value.
  useLayoutEffect(() => {
    const field = queryInput.current;
    if (!field || field.value === field.defaultValue) return;
    const typed = field.value.slice(0, 500);
    setTouched(true);
    setQuery(typed);
    onQueryChangeRef.current?.(typed);
  }, []);
  useEffect(() => {
    const nextQuery = initialQuery.slice(0, 500);
    if (!nextQuery || reportedPrefill.current === nextQuery) return;
    reportedPrefill.current = nextQuery;
    onPrefillQueryChangeRef.current?.(nextQuery);
  }, [initialQuery]);
  useEffect(() => {
    if (touched || initialQuery === appliedPrefill.current) return;
    appliedPrefill.current = initialQuery;
    const nextQuery = initialQuery.slice(0, 500);
    let cancelled = false;
    // Prefill is an external handoff. Defer its state adoption so React 19 does
    // not treat the effect as a synchronous render cascade.
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setQuery(nextQuery);
      if (nextQuery && reportedPrefill.current !== nextQuery) {
        reportedPrefill.current = nextQuery;
        onPrefillQueryChangeRef.current?.(nextQuery);
      }
    });
    return () => { cancelled = true; };
  }, [initialQuery, touched]);

  function submit() {
    if (!ready) return;
    const trimmed = query.trim();
    const ask = trimmed || starter?.ask.trim();
    if (!ask) {
      setEmptyAsk(true);
      queryInput.current?.focus();
      return;
    }
    if (!trimmed) trackEvent("plan_one_tap", { outcome: "starter" });
    onSubmit(withOptions(ask), requestedCountForQuery(ask));
  }

  const submitRef = useRef(submit);
  useEffect(() => { submitRef.current = submit; });
  useEffect(() => {
    if (!ready) return;
    // After the composer's own first effects, as a tap would be.
    const timer = window.setTimeout(() => {
      if (takePlanEarlySubmit(document)) submitRef.current();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [ready]);

  function requestedCountForQuery(ask: string): PlanStopCount | undefined {
    return stopCountTouched ? stopCount : resolvePlanStopCountIntent(ask, initialStopCount, initialStopCountSource).stopCount;
  }

  function submitChip(value: string) {
    if (!ready) return;
    const hadTypedQuery = Boolean(query.trim());
    // Typed text wins: a chip may fill an empty field and submit, but it must
    // never wipe or auto-submit over a query the drinker already typed.
    if (hadTypedQuery) return;
    onSubmit(withOptions(value), requestedCountForQuery(value));
  }

  const submitArea = (area: NightArea) => onSubmit(withOptions(oneTapQuery(area)), requestedCountForQuery(oneTapQuery(area)));
  // The position can take seconds: plan with the options as they are when it arrives.
  const submitAreaRef = useRef(submitArea);
  useEffect(() => { submitAreaRef.current = submitArea; });

  // The note stands at the field that takes the focus: on a phone the button is out of sight by then.
  function explainOneTap(reason: Parameters<typeof oneTapMessage>[0]) {
    setEmptyAsk(false);
    setOneTapNote(oneTapMessage(reason));
    queryInput.current?.focus();
  }

  // Location is requested only after a tap, when no remembered area is available.
  function submitOneTap() {
    if (!ready || locating) return;
    setOneTapNote("");
    if (rememberedArea) {
      trackEvent("plan_one_tap", { outcome: "remembered" });
      submitArea(rememberedArea);
      return;
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      trackEvent("plan_one_tap", { outcome: "no-location" });
      explainOneTap("unsupported");
      return;
    }
    setLocating(true);
    requestCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        // Words typed since the tap win, and a page that has moved on plans nothing.
        if (!queryInput.current || queryInput.current.value.trim()) return;
        const area = locatedOneTapArea(coords.latitude, coords.longitude);
        if (!area) {
          trackEvent("plan_one_tap", { outcome: "out-of-range" });
          explainOneTap("out-of-range");
          return;
        }
        trackEvent("plan_one_tap", { outcome: "located" });
        submitAreaRef.current(area);
      },
      (error) => {
        setLocating(false);
        trackEvent("plan_one_tap", { outcome: "no-location" });
        explainOneTap(nearMeLocationFailure(error));
      },
      NEAR_ME_LOCATION_OPTIONS,
    );
  }

  const chosenOptions = [
    `${stopCount} pub ${stopCount === 1 ? "stop" : "stops"}`,
    ...(budgetCrawl ? [PLAN_BUDGET_CRAWL_LABEL] : []),
    ...(dryRound ? [DRY_ROUND_LABEL] : []),
  ].join(", ");

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    submit();
  }

  return (
    <Screen
      as="section"
      className="planDescribeFirst planPage__intro"
      title={PLAN_HEADING}
      titleId="plan-describe-first-title"
      actionsAfterContent
      primaryShape="pill"
      primary={
        <button
          type="button"
          suppressHydrationWarning
          aria-disabled={ready ? undefined : true}
          aria-describedby={starter && !query.trim() ? "plan-starter-title" : undefined}
          onClick={submit}
        >
          {PLAN_SUBMIT_LABEL}
        </button>
      }
      secondary={
        <>
          <button
            type="button"
            aria-disabled={ready ? undefined : true}
            onClick={() => { if (ready) onGuideMeInstead(requestedCountForQuery(query)); }}
          >
            {PLAN_STEP_BY_STEP_LABEL}
          </button>
          {onMakeOwnCrawl ? (
            <button type="button" disabled={!ready} onClick={onMakeOwnCrawl}>Pick pubs</button>
          ) : null}
        </>
      }
    >
      {/* Plain markup, not a form: this whole surface already sits inside
          PlanComposerForm's own <form>, and a nested <form> is invalid HTML
          that browsers silently reparent, breaking native submission. */}
      {starter?.route}
      <div className="planDescribeFirst__form">
        <label className="planComposer__srOnly" htmlFor="plan-describe-first-query">{PLAN_FIELD_LABEL}</label>
        <input
          ref={queryInput}
          id="plan-describe-first-query"
          type="text"
          value={query}
          // Until live the field belongs to no form, so Enter cannot submit the page natively.
          form={ready ? undefined : "plan-describe-first-painted"}
          aria-invalid={emptyAsk && !query.trim() ? true : undefined}
          aria-describedby={query.trim() ? undefined : emptyAsk ? "plan-describe-first-empty" : oneTapNote ? "plan-describe-first-one-tap-note" : undefined}
          onChange={(event) => {
            setTouched(true);
            setEmptyAsk(false);
            const value = event.target.value;
            setQuery(value);
            onQueryChange?.(value);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Quiet in Clapham for 4"
          maxLength={500}
        />
        {emptyAsk && !query.trim() ? (
          <p id="plan-describe-first-empty" className="planDescribeFirst__empty" role="alert">
            Add an area, group size and budget.
          </p>
        ) : oneTapNote && !query.trim() ? (
          <p id="plan-describe-first-one-tap-note" className="planDescribeFirst__oneTapNote" role="status">{oneTapNote}</p>
        ) : null}
        {ready ? null : <>
          <p id={PLAN_EARLY_BUSY_ID} className="planDescribeFirst__oneTapNote" role="status" hidden suppressHydrationWarning>Finding pubs…</p>
          <p id={PLAN_EARLY_FAILED_ID} className="planDescribeFirst__empty" role="alert" hidden suppressHydrationWarning>The planner hasn’t loaded. Check your signal and try again.</p>
          <script dangerouslySetInnerHTML={{ __html: PLAN_EARLY_SUBMIT_SCRIPT }} />
        </>}
      </div>
      {/* The row names active options because they change the next request
          even while the native details element is closed. */}
      <details className="planDescribeFirst__options">
        <summary>
          <span>Options</span>
          <span className="planDescribeFirst__optionsChosen">{chosenOptions}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="planDescribeFirst__optionsBody">
          <PlanStopCountPicker
            value={stopCount}
            ready={ready}
            onChange={(next) => {
              if (onStopCountChange) onStopCountChange(next);
              else {
                setLocalStopCountTouched(true);
                setLocalStopCount(next);
              }
            }}
          />
          <div className="planDescribeFirst__budget">
            <Chip
              aria-pressed={budgetCrawl}
              aria-describedby="plan-describe-first-budget-note"
              aria-disabled={ready ? undefined : true}
              onClick={() => { if (ready) setBudgetCrawl((on) => !on); }}
            >
              {PLAN_BUDGET_CRAWL_LABEL}
            </Chip>
            <p id="plan-describe-first-budget-note" className="planDescribeFirst__budgetNote">{PLAN_BUDGET_CRAWL_NOTE}</p>
          </div>
          <div className="planDescribeFirst__dry">
            <Chip
              aria-pressed={dryRound}
              aria-describedby="plan-describe-first-dry-note"
              aria-disabled={ready ? undefined : true}
              onClick={() => {
                if (!ready) return;
                dryRoundTouched.current = true;
                setDryRound((on) => !on);
              }}
            >
              <span aria-hidden="true">🥤</span>{DRY_ROUND_LABEL}
            </Chip>
            <p id="plan-describe-first-dry-note" className="planDescribeFirst__budgetNote">{DRY_ROUND_NOTE}</p>
          </div>
          {/* Gone once the reader types: their words are the plan, and a tap that
              replaced them would be the chip rule broken (see submitChip). */}
          {query.trim() ? null : (
            <div className="planDescribeFirst__oneTap">
              <button
                type="button"
                className="planDescribeFirst__chip planDescribeFirst__chip--oneTap"
                aria-disabled={ready && !locating ? undefined : true}
                aria-busy={locating || undefined}
                onClick={submitOneTap}
              >
                {/* The same two marks the step-by-step area question uses. */}
                {rememberedArea ? <MapPin size={16} aria-hidden="true" /> : <LocateFixed size={16} aria-hidden="true" />}
                {locating ? "Finding you…" : oneTapLabel(rememberedArea)}
              </button>
            </div>
          )}
          <WantedPlanChips ready={ready} onPick={submitChip} />
          <div className="planDescribeFirst__chips" role="group" aria-label="Examples">
            {DESCRIBE_FIRST_SHOWN_EXAMPLES.map((example) => (
              <button
                key={example.key}
                type="button"
                className={example.culture ? "planDescribeFirst__chip planDescribeFirst__chip--culture" : "planDescribeFirst__chip"}
                aria-disabled={ready ? undefined : true}
                onClick={() => submitChip(example.query)}
              >
                <span aria-hidden="true">{example.picture}</span> {example.label}
              </button>
            ))}
          </div>
        </div>
      </details>
    </Screen>
  );
}
