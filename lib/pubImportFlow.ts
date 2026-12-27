// BROWSER-SAFE LEAF. The steps of bringing a sheet in: paste it, check what it
// reads as, then save. One pure transition (docs/rules/state-machines.md).
//
// WHAT IS SAVED IS WHAT WAS SHOWN. An answer stays beside the request that
// produced it, and a save sends that request again. A request that failed or
// was overtaken leaves no trace.

import type { BusinessImport, ImportMapping } from "@/lib/pubImport";

/** What the operator knows that the sheet does not say. */
export type ImportAnswersSent = { mapping?: ImportMapping; supplier?: string };
export type ImportRequest = { text: string; answers: ImportAnswersSent; confirm: boolean };
/** An answer on screen, and the request it answers. */
type Shown = { read: BusinessImport; from: ImportRequest };

/**
 * `saveTried`: a save went out for this sheet. Its answer may have been lost
 * after the lines landed, so the caller reads the list again when this closes.
 */
export type ImportFlow =
  /** The paste box. */
  | { phase: "open"; error: string | null }
  /** A request is out. `shown` is the last answer, kept on screen until this one lands. */
  | { phase: "asking"; ask: number; request: ImportRequest; shown: Shown | null; saveTried: boolean }
  /** What the sheet reads as. Nothing is saved yet, unless a save went out and its answer never came. */
  | { phase: "checked"; shown: Shown; error: string | null; saveTried: boolean }
  | { phase: "saved"; read: BusinessImport };

export type ImportFlowEvent =
  | { type: "refused"; message: string }
  | { type: "asked"; ask: number; request: ImportRequest }
  | { type: "answered"; ask: number; read: BusinessImport }
  | { type: "failed"; ask: number; message: string };

export const IMPORT_OPEN: ImportFlow = { phase: "open", error: null };

export function transitionImport(state: ImportFlow, event: ImportFlowEvent): ImportFlow {
  switch (event.type) {
    case "refused":
      return state.phase === "open" ? { phase: "open", error: event.message } : state;
    case "asked": {
      // Nothing is asked after a save or while one is out, and nothing is saved that is not on screen.
      if (state.phase === "saved" || (state.phase === "asking" && state.request.confirm)) return state;
      const shown = state.phase === "open" ? null : state.shown;
      if (event.request.confirm && !shown) return state;
      return { phase: "asking", ask: event.ask, request: event.request, shown, saveTried: event.request.confirm || (state.phase !== "open" && state.saveTried) };
    }
    case "answered":
      // An answer to an earlier request changes nothing.
      if (state.phase !== "asking" || state.ask !== event.ask) return state;
      return event.read.saved
        ? { phase: "saved", read: event.read }
        : { phase: "checked", shown: { read: event.read, from: state.request }, error: null, saveTried: state.saveTried };
    case "failed":
      if (state.phase !== "asking" || state.ask !== event.ask) return state;
      return state.shown
        ? { phase: "checked", shown: state.shown, error: event.message, saveTried: state.saveTried }
        : { phase: "open", error: event.message };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
