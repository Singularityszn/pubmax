// BROWSER-SAFE LEAF. The steps of bringing a sheet in: paste it, check what it
// reads as, then save. One pure transition (docs/rules/state-machines.md).

import type { BusinessImport } from "@/lib/pubImport";

export type ImportFlow =
  /** The paste box. */
  | { phase: "open"; error: string | null }
  /** A request is out. `read` is the last answer, kept on screen until this one lands. */
  | { phase: "asking"; ask: number; read: BusinessImport | null }
  /** What the sheet reads as. Nothing is saved yet. */
  | { phase: "checked"; read: BusinessImport; error: string | null }
  | { phase: "saved"; read: BusinessImport };

export type ImportFlowEvent =
  | { type: "refused"; message: string }
  | { type: "asked"; ask: number }
  | { type: "answered"; ask: number; read: BusinessImport }
  | { type: "failed"; ask: number; message: string };

export const IMPORT_OPEN: ImportFlow = { phase: "open", error: null };

export function transitionImport(state: ImportFlow, event: ImportFlowEvent): ImportFlow {
  switch (event.type) {
    case "refused":
      return state.phase === "open" ? { phase: "open", error: event.message } : state;
    case "asked":
      if (state.phase === "saved") return state;
      return { phase: "asking", ask: event.ask, read: state.phase === "open" ? null : state.read };
    case "answered":
      // An answer to an earlier request changes nothing.
      if (state.phase !== "asking" || state.ask !== event.ask) return state;
      return event.read.saved ? { phase: "saved", read: event.read } : { phase: "checked", read: event.read, error: null };
    case "failed":
      if (state.phase !== "asking" || state.ask !== event.ask) return state;
      return state.read ? { phase: "checked", read: state.read, error: event.message } : { phase: "open", error: event.message };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
