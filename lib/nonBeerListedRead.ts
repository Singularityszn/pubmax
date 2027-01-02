import type { NonBeerListedIndex } from "@/lib/landingNonBeerEligibility";
import type { ListedPourObservation } from "@/lib/listedPourObservation";

/** Older cached indexes contain only these four drinks. */
export const FIRST_LISTED_LANES = ["wine", "cocktail", "af", "coffee"] as const;

export type MapListedIndex = Pick<NonBeerListedIndex, (typeof FIRST_LISTED_LANES)[number]> & Partial<NonBeerListedIndex> & {
  softDrinks?: Record<string, ListedPourObservation[]>;
  /** The cheapest hot tea for one per pub, from lib/genuineTea.ts. */
  tea?: Record<string, ListedPourObservation>;
};

export type NonBeerListedRead =
  | { phase: "loading"; attempt: number }
  | { phase: "degraded"; attempt: number }
  | { phase: "ready"; attempt: number; index: MapListedIndex };
type Event = { type: "start" } | { type: "retry" } | { type: "ready"; attempt: number; index: MapListedIndex } | { type: "failed"; attempt: number };

export function transitionNonBeerListedRead(state: NonBeerListedRead, event: Event): NonBeerListedRead {
  switch (event.type) {
    case "start": return state.phase === "degraded" ? { phase: "loading", attempt: state.attempt } : state;
    case "retry": return state.phase !== "loading" ? { phase: "loading", attempt: state.attempt + 1 } : state;
    case "ready": return state.phase !== "ready" && event.attempt === state.attempt ? { phase: "ready", attempt: state.attempt, index: event.index } : state;
    case "failed": return state.phase !== "ready" && event.attempt === state.attempt ? { phase: "degraded", attempt: state.attempt } : state;
    default: { const unreachable: never = event; return unreachable; }
  }
}
