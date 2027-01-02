import { useEffect, useRef } from "react";
import { getCity } from "@/lib/cities";
import { DEFAULT_PLAN_COMPOSER_TITLE } from "@/lib/planTitles";
import { PLAN_START_PARAM, planStartFromWords } from "@/lib/planWhen";
import { londonNightsAhead } from "@/lib/planIntake";
import { requestsManualPlanEntry } from "@/lib/mapArrivalParams";
import { explicitPlanArea, explicitPlanCity, replacePlanCityInLocation } from "@/lib/planDestinationCity";
import { waitingDraftWords } from "@/lib/palPlanHandoff";
import { parsePlanDescribeFromSearch, parsePlanHandoffQueryFromSearch } from "@/lib/planOccasion";
import type { PlanIntakeDraft } from "@/lib/planIntake";
import type { OnboardingAlternative } from "@/lib/planOnboardingRecovery";

type UrlPrefill = {
  /** Any prefill the address carries: `occasion`, `describe` or `query`. */
  ask: string | null;
  /** The Pub Pal handoff `query` alone, which is the narrower question. */
  handoffAsk: string | null;
  manualCrawl: boolean;
};

export const NO_URL_PREFILL: UrlPrefill = { ask: null, handoffAsk: null, manualCrawl: false };

/**
 * The ask a `/plan` URL carries, both the wide answer and the narrow one.
 *
 * Only read once the page can persist: the server knows no address, so a read
 * during the hydration render would paint a field the server left empty and
 * mismatch it. `PlanComposerForm` is remounted under a fresh key the moment
 * hydration lands. On a client-side navigation the render-phase read can still
 * see the previous route, so `PlanComposerForm` re-reads in `useLayoutEffect`
 * after the router commits the new address. Nothing but `window.location` is
 * touched.
 */
export function describeAskFromLocation(): UrlPrefill {
  if (typeof window === "undefined") return NO_URL_PREFILL;
  try {
    const { search } = window.location;
    return {
      ask: parsePlanDescribeFromSearch(search),
      handoffAsk: parsePlanHandoffQueryFromSearch(search),
      manualCrawl: requestsManualPlanEntry(search),
    };
  } catch {
    return NO_URL_PREFILL;
  }
}

/** The reader's answer rides on the history entry, so a reload keeps it and a new link starts without one. */
const ANSWER_KEY = "pubmaxPlanLink";

type LinkCity = ReturnType<typeof explicitPlanCity>;

type PlanLinkAnswer = {
  ask: string;
  answer: "kept" | "sent" | null;
  suggestedTitle?: string;
  /** The link's own city, held back while the saved plan of another city is open. */
  city: LinkCity;
  /** The night area that named the city, when the link asked for one. */
  area: string | null;
};

type SavedStop = { venueId?: string; venueName?: string };

function readEntry(): PlanLinkAnswer | null {
  if (typeof window === "undefined") return null;
  const saved = (window.history.state as Record<string, unknown> | null)?.[ANSWER_KEY] as Partial<PlanLinkAnswer> | null | undefined;
  return saved?.ask ? { ask: saved.ask, answer: saved.answer ?? null, suggestedTitle: saved.suggestedTitle, city: saved.city ?? null, area: saved.area ?? null } : null;
}

function readAnswer(ask: string | null): PlanLinkAnswer | null {
  const entry = readEntry();
  return ask && entry?.ask === ask ? entry : null;
}

function writeAnswer(answer: PlanLinkAnswer | null): void {
  window.history.replaceState({ ...window.history.state, [ANSWER_KEY]: answer }, "");
}

export function planLinkKept(ask: string | null): boolean {
  return readAnswer(ask)?.answer === "kept";
}

/** The start that the map's planner read from the words. Taken once, so a reload keeps the reader's own later choice. */
function takePlanLinkStart(): string | null {
  const url = new URL(window.location.href);
  const start = url.searchParams.get(PLAN_START_PARAM);
  if (!start) return null;
  url.searchParams.delete(PLAN_START_PARAM);
  window.history.replaceState(window.history.state, "", url);
  return londonNightsAhead(start)?.past === false ? start : null;
}

/** Gives the link's start to the page once the page may read its link. */
export function usePlanLinkStart(ready: boolean, onStart: (start: string) => void): void {
  const give = useRef(onStart);
  useEffect(() => { give.current = onStart; });
  useEffect(() => {
    const start = ready ? takePlanLinkStart() : null;
    if (start) void Promise.resolve().then(() => give.current(start));
  }, [ready]);
}

export function timedPlanLink(ask: string, recoveredStart?: string | null) {
  const held = readAnswer(ask);
  const resume = recoveredStart && held?.answer === "sent";
  const requested = planStartFromWords(ask);
  if (!requested && !(resume && held?.suggestedTitle)) return null;
  return timedLink(ask, resume ? undefined : requested ?? undefined, resume && held?.suggestedTitle || DEFAULT_PLAN_COMPOSER_TITLE);
}

export function resumeTimedPlanLink(ask: string) {
  const held = readAnswer(ask);
  return held?.answer === "sent" && held.suggestedTitle ? timedLink(ask, undefined, held.suggestedTitle) : null;
}

function timedLink(ask: string, start: string | undefined, prior: string) {
  return {
    start,
    suggest(title: string) {
      const previous = prior;
      prior = title;
      const entry = readAnswer(ask);
      if (entry?.answer === "sent") writeAnswer({ ...entry, suggestedTitle: title });
      return (current: string) => current === previous ? title : current;
    },
  };
}

export function markPlanLink(ask: string | null, answer: "kept" | "sent"): void {
  const held = readAnswer(ask);
  if (ask) writeAnswer({ ask, answer, city: held?.city ?? null, area: held?.area ?? null, suggestedTitle: held?.suggestedTitle });
}

/** A saved plan opens only without another city in the address, so the link's city and area wait with its request. */
export function holdPlanLinkCity(ask: string | null): void {
  const city = explicitPlanCity(window.location.search);
  if (ask && city) writeAnswer({ ask, answer: readAnswer(ask)?.answer ?? null, city, area: explicitPlanArea(window.location.search) });
  replacePlanCityInLocation(null);
}

/** Without a request the switch brought a saved plan back, and that plan decides the city. */
export function startPlanLink(ask: string | null): void {
  if (!ask) return replacePlanCityInLocation(null);
  const held = readAnswer(ask);
  if (!held) return;
  writeAnswer(null);
  if (held.city) replacePlanCityInLocation(held.city, held.area);
}

/** A saved plan picked by name opens at once. A request that has not started goes on waiting beside it. */
export function passPlanLink(waiting: string | null): void {
  markPlanLink(waiting, "kept");
  holdPlanLinkCity(waiting);
}

const cityRequest = (city: NonNullable<LinkCity>) => `A plan in ${getCity(city).displayName}`;

/** The reader's own choice of city is already an answer, so a reload opens the plan it belongs to. */
export function pickPlanCity(city: LinkCity): void {
  replacePlanCityInLocation(city);
  const { ask, handoffAsk } = describeAskFromLocation();
  if (city && !handoffAsk) markPlanLink(ask || cityRequest(city), "sent");
}

/** The words a map question left in the tab for the city this address asks for, or asked for before the saved plan opened. */
export function planLinkWords(draft: string | null, city: LinkCity): string | null {
  return describeAskFromLocation().ask ? null : waitingDraftWords(draft, city ?? readEntry()?.city ?? null, true);
}

/** A pub the reader only accepted is not a route. */
export function hasSavedRoute(stops: readonly SavedStop[], acceptedVenueId: string | null): boolean {
  return stops.some((stop) => (stop.venueId || stop.venueName?.trim()) && stop.venueId !== acceptedVenueId);
}

/**
 * What a `/plan` address asks for: its words, or its city alone when that city
 * is not the saved plan's. A city that leaves every saved plan open asks nothing.
 */
export function planLinkRequest({ ask, city, otherCity, savedRoute, alternative }: {
  ask: string | null;
  city: LinkCity;
  otherCity: boolean;
  savedRoute: boolean;
  alternative: OnboardingAlternative | null;
}): string | null {
  if (ask) return ask;
  if (!city) {
    const held = readEntry();
    const waits = held?.city && held.answer !== "sent" && held.ask === cityRequest(held.city);
    return waits && alternative?.currentRequestId !== held.ask ? held.ask : null;
  }
  const request = cityRequest(city);
  const open = alternative?.currentRequestId === request && alternative.requestId === request;
  return open || (otherCity && (savedRoute || alternative?.otherRequestId === request)) ? request : null;
}

type SavedPlan = {
  intent: { conciergeQuery: string; explicitNightContext?: object };
  handoff: { heldVenueId?: string | null } | null;
  recoveredDraft: { stops: readonly unknown[] } | null;
  route: { route: object | null };
  requestIntake: Pick<PlanIntakeDraft, "settledSteps" | "skippedSteps" | "answers"> | null;
};

/** Any answer the reader gave. A stop count read from the words of the address is not theirs. */
function hasPlanAnswer(intake: SavedPlan["requestIntake"]): boolean {
  if (!intake) return false;
  const { stopCount, stopCountSource, ...answers } = intake.answers;
  return intake.settledSteps.length > 0 || intake.skippedSteps.length > 0
    || (stopCount !== undefined && stopCountSource !== "text")
    || Object.values(answers).some((answer) => Array.isArray(answer) ? answer.length > 0 : answer !== null);
}

/**
 * The planner saves the form it opened on, so a reload or a sign-in brings the reader back to their own request.
 * "open" is that plan, with their changes. "fresh" is a form saved before the words reached it, which holds nothing.
 * Null is a different plan, and the reader has to choose.
 */
export function savedPlanOpensRequest(ask: string | null, saved: SavedPlan | null): "open" | "fresh" | null {
  if (!ask || !saved || saved.handoff?.heldVenueId) return null;
  const words = saved.intent.conciergeQuery.trim();
  if (words) return words === ask ? "open" : null;
  const empty = !saved.route.route && !saved.recoveredDraft?.stops.length && !hasPlanAnswer(saved.requestIntake)
    && !Object.keys(saved.intent.explicitNightContext ?? {}).length;
  return empty ? "fresh" : null;
}

/**
 * What a `/plan` link does to the plan this browser holds: "ask" before it
 * replaces a saved route, or "open" the route it already made. Null when no
 * saved route is at stake.
 */
export function planLinkOverSavedRoute({ ask, sends, savedAsk, savedRoute, otherCity }: {
  ask: string | null;
  /** The planner starts on this ask by itself. Any other link only matters in another city. */
  sends: boolean;
  savedAsk: string;
  savedRoute: boolean;
  otherCity: boolean;
}): "ask" | "open" | null {
  const held = readAnswer(ask);
  if (!ask || !savedRoute || !(sends || otherCity || held?.city)) return null;
  if (held?.answer === "sent") return "open";
  return savedAsk.trim() === ask && !otherCity && !held?.city ? "open" : "ask";
}
