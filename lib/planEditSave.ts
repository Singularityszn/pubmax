export type PlanEditSaveScope = { planId: string; memberToken: string; attempt: number };
export type PlanEditSaveState =
  | { phase: "idle" }
  | { phase: "saving"; scope: PlanEditSaveScope }
  | { phase: "slow"; scope: PlanEditSaveScope }
  | { phase: "saved" };
export type PlanEditSaveEvent =
  | { type: "start"; scope: PlanEditSaveScope }
  | { type: "slow"; scope: PlanEditSaveScope }
  | { type: "succeeded"; scope: PlanEditSaveScope }
  | { type: "settled"; scope: PlanEditSaveScope }
  | { type: "reset" };

export function planEditSaveInFlight(state: PlanEditSaveState): state is Extract<PlanEditSaveState, { scope: PlanEditSaveScope }> {
  return state.phase === "saving" || state.phase === "slow";
}

function matchesSave(state: PlanEditSaveState, scope: PlanEditSaveScope): boolean {
  return planEditSaveInFlight(state) && state.scope.planId === scope.planId
    && state.scope.memberToken === scope.memberToken && state.scope.attempt === scope.attempt;
}

export function transitionPlanEditSave(state: PlanEditSaveState, event: PlanEditSaveEvent): PlanEditSaveState {
  switch (event.type) {
    case "start":
      return planEditSaveInFlight(state) ? state : { phase: "saving", scope: event.scope };
    case "reset":
      return state.phase === "saved" ? { phase: "idle" } : state;
    case "slow":
      return state.phase === "saving" && matchesSave(state, event.scope) ? { phase: "slow", scope: state.scope } : state;
    case "succeeded":
      return matchesSave(state, event.scope) ? { phase: "saved" } : state;
    case "settled":
      return matchesSave(state, event.scope) ? { phase: "idle" } : state;
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
