import { requestsManualPlanEntry } from "@/lib/mapArrivalParams";
import { explicitPlanCity, replacePlanCityInLocation } from "@/lib/planDestinationCity";
import { parsePlanDescribeFromSearch, parsePlanHandoffQueryFromSearch } from "@/lib/planOccasion";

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

type PlanLinkAnswer = {
  ask: string;
  answer: "kept" | "sent" | null;
  /** The link's own city, held back while the saved plan of another city is open. */
  city: ReturnType<typeof explicitPlanCity>;
};

type SavedStop = { venueId?: string; venueName?: string };

function readAnswer(ask: string | null): PlanLinkAnswer | null {
  if (!ask || typeof window === "undefined") return null;
  const saved = (window.history.state as Record<string, unknown> | null)?.[ANSWER_KEY] as Partial<PlanLinkAnswer> | null | undefined;
  return saved?.ask === ask ? { ask, answer: saved.answer ?? null, city: saved.city ?? null } : null;
}

function writeAnswer(answer: PlanLinkAnswer | null): void {
  window.history.replaceState({ ...window.history.state, [ANSWER_KEY]: answer }, "");
}

export function planLinkKept(ask: string | null): boolean {
  return readAnswer(ask)?.answer === "kept";
}

export function markPlanLink(ask: string | null, answer: "kept" | "sent"): void {
  if (ask) writeAnswer({ ask, answer, city: readAnswer(ask)?.city ?? null });
}

/** A saved plan opens only without another city in the address, so the link's city waits with its request. */
export function holdPlanLinkCity(ask: string | null): void {
  const city = explicitPlanCity(window.location.search);
  if (ask && city) writeAnswer({ ask, answer: readAnswer(ask)?.answer ?? null, city });
  replacePlanCityInLocation(null);
}

/** Without a request the switch brought a saved plan back, and that plan decides the city. */
export function startPlanLink(ask: string | null): void {
  if (!ask) return replacePlanCityInLocation(null);
  const held = readAnswer(ask);
  if (!held) return;
  writeAnswer(null);
  if (held.city) replacePlanCityInLocation(held.city);
}

/**
 * What a `/plan?query=` link does to the plan this browser holds: "ask" before
 * it replaces a saved route, or "open" the route it already made. Null when no
 * saved route is at stake. A pub the reader only accepted is not a route.
 */
export function planLinkOverSavedRoute({ ask, savedAsk, stops, acceptedVenueId, otherCity }: {
  ask: string | null;
  savedAsk: string;
  stops: readonly SavedStop[];
  acceptedVenueId: string | null;
  otherCity: boolean;
}): "ask" | "open" | null {
  if (!ask || !stops.some((stop) => (stop.venueId || stop.venueName?.trim()) && stop.venueId !== acceptedVenueId)) return null;
  const held = readAnswer(ask);
  if (held?.answer === "sent") return "open";
  return savedAsk.trim() === ask && !otherCity && !held?.city ? "open" : "ask";
}
