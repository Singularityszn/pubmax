import type { PubSave } from "@/lib/pubSaveIntent";

type SaveReturn =
  | { phase: "idle" }
  | { phase: "missing"; choice: Pick<PubSave, "owner" | "venueId"> }
  | { phase: "saving" | "failed"; choice: PubSave }
  | { phase: "saved"; choice: PubSave; lists: string[] | null };
type SaveEvent = { start: PubSave } | { missing: Pick<PubSave, "owner" | "venueId"> }
  | { result: string[] | "private" | null; token: string } | "dismiss";

export function saveTransition(state: SaveReturn, event: SaveEvent): SaveReturn {
  if (event === "dismiss") return state.phase === "idle" ? state : { phase: "idle" };
  if ("missing" in event) return { phase: "missing", choice: event.missing };
  if ("start" in event) return { phase: "saving", choice: event.start };
  if (state.phase !== "saving" || event.token !== state.choice.token) return state;
  return event.result
    ? { phase: "saved", choice: state.choice, lists: event.result === "private" ? null : event.result }
    : { phase: "failed", choice: state.choice };
}
