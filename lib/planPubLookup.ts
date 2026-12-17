type Pub = { id: string; name: string };

type Lookup =
  | { phase: "idle" }
  | { phase: "loading"; key: string }
  | { phase: "failed"; key: string }
  | { phase: "ready"; key: string; pub: Pub };

export const idleLookup: Lookup = { phase: "idle" };

/** Each lookup owns either a sign-in label or the result of restoring a stop. */
export function transitionPubLookup(state: Lookup, event: Lookup): Lookup {
  if (event.phase === "idle" || event.phase === "loading") return event;
  return state.phase === "loading" && state.key === event.key ? event : state;
}

export function readPlanPub(body: unknown): Pub | null {
  const venue = (body as { venue?: { id?: unknown; name?: unknown } } | null)?.venue;
  if (typeof venue?.id !== "string" || !/^[A-Za-z0-9:_-]{1,128}$/.test(venue.id)) return null;
  return { id: venue.id, name: typeof venue.name === "string" ? venue.name : "" };
}
