// The cover picker's lifecycle on one Plan: read who may see and edit the
// cover, then save or remove it. One machine, so a late answer for another
// Plan or another attempt changes nothing.

import type { PlanCoverState } from "@/lib/planCover";

export type PlanCoverPickerState =
  | { phase: "loading"; planId: string }
  /** Covers are not available here, or this reader holds no seat. Nothing renders. */
  | { phase: "hidden"; planId: string }
  | { phase: "ready"; planId: string; cover: PlanCoverState; message: string }
  | { phase: "saving"; planId: string; cover: PlanCoverState; requestId: number };

export type PlanCoverPickerEvent =
  | { type: "opened"; planId: string }
  | { type: "read"; planId: string; cover: PlanCoverState | null }
  | { type: "save"; requestId: number }
  | { type: "saved"; planId: string; requestId: number; cover: PlanCoverState }
  | { type: "failed"; planId: string; requestId: number; message: string }
  | { type: "photo_broken"; coverId: string };

export function transitionPlanCoverPicker(state: PlanCoverPickerState, event: PlanCoverPickerEvent): PlanCoverPickerState {
  switch (event.type) {
    case "opened":
      return state.planId === event.planId ? state : { phase: "loading", planId: event.planId };
    case "read":
      if (state.phase !== "loading" || state.planId !== event.planId) return state;
      return event.cover?.available
        ? { phase: "ready", planId: state.planId, cover: event.cover, message: "" }
        : { phase: "hidden", planId: state.planId };
    case "save":
      if (state.phase !== "ready" || !state.cover.canEdit) return state;
      return { phase: "saving", planId: state.planId, cover: state.cover, requestId: event.requestId };
    case "saved":
    case "failed":
      // An answer for another Plan or another attempt changes nothing.
      if (state.phase !== "saving" || state.planId !== event.planId || state.requestId !== event.requestId) return state;
      return event.type === "saved"
        ? { phase: "ready", planId: state.planId, cover: event.cover, message: "" }
        : { phase: "ready", planId: state.planId, cover: state.cover, message: event.message };
    case "photo_broken":
      if (state.phase !== "ready" || state.cover.coverId !== event.coverId) return state;
      return { ...state, cover: { ...state.cover, coverId: null } };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

/** The photo this state shows, or null when the parent's fallback stands. */
export function planCoverPickerCoverId(state: PlanCoverPickerState): string | null {
  return state.phase === "ready" || state.phase === "saving" ? state.cover.coverId : null;
}
