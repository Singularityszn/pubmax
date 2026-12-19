export type PubVisitState = { scope: string } & (
  | { phase: "idle" }
  | { phase: "changing"; wanted: boolean }
  | { phase: "ready"; saved: boolean }
  | { phase: "failed"; message: string; saved: boolean }
);

type VisitEvent = { scope: string } & (
  | { type: "reset" | "confirmed" }
  | { type: "read"; saved: boolean | null }
  | { type: "change"; wanted: boolean }
  | { type: "failed"; message: string }
);

export function transitionPubVisit(state: PubVisitState, event: VisitEvent): PubVisitState {
  const { scope } = event;
  if (event.type !== "reset" && scope !== state.scope) return state;
  switch (event.type) {
    case "reset": return { scope, phase: "idle" };
    case "read":
      if (state.phase !== "idle") return state;
      return event.saved === null
        ? { scope, phase: "failed", saved: false, message: "Couldn’t check your list. Tap Want to visit to save this pub." }
        : { scope, phase: "ready", saved: event.saved };
    case "change": return state.phase === "changing" ? state : { scope, phase: "changing", wanted: event.wanted };
    case "confirmed": return state.phase === "changing" ? { scope, phase: "ready", saved: state.wanted } : state;
    case "failed":
      // Keep the last confirmed choice so retrying a removal cannot publish the pub.
      return { scope, phase: "failed", saved: state.phase === "changing" && !state.wanted, message: event.message };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
