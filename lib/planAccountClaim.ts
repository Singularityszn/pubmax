// A lifetime fences one bounded claim run, including a new run after resume.

type RetryAttempt = 1 | 2;
type ClaimAttempt = 0 | RetryAttempt;
const PLAN_ACCOUNT_CLAIM_DELAYS_MS: Record<RetryAttempt, number> = { 1: 250, 2: 1_000 };
export const PLAN_ACCOUNT_CLAIM_DEADLINE_MS = 8_000;

export type PlanAccountClaimOutcome = "claimed" | "refused" | "transient";

export type PlanAccountClaimState =
  | { phase: "sending"; lifetime: number; attempt: ClaimAttempt }
  | { phase: "waiting"; lifetime: number; attempt: RetryAttempt }
  | { phase: "exhausted"; lifetime: number }
  | { phase: "claimed" }
  | { phase: "refused" }
  | { phase: "stopped" };

export type PlanAccountClaimEvent =
  | { type: "answered"; lifetime: number; attempt: ClaimAttempt; outcome: PlanAccountClaimOutcome }
  | { type: "waited"; lifetime: number; attempt: RetryAttempt }
  | { type: "departed"; lifetime: number }
  | { type: "resumed" }
  | { type: "disposed" };

export const INITIAL_PLAN_ACCOUNT_CLAIM: PlanAccountClaimState = { phase: "sending", lifetime: 0, attempt: 0 };

export function planAccountClaimOutcome(response: { ok: boolean; status: number } | null): PlanAccountClaimOutcome {
  if (!response || response.status === 429 || response.status === 503) return "transient";
  return response.ok ? "claimed" : "refused";
}

export function planAccountClaimDelay(state: Extract<PlanAccountClaimState, { phase: "waiting" }>): number {
  return PLAN_ACCOUNT_CLAIM_DELAYS_MS[state.attempt];
}

function retry(lifetime: number, attempt: ClaimAttempt): PlanAccountClaimState {
  return attempt === 2 ? { phase: "exhausted", lifetime }
    : { phase: "waiting", lifetime, attempt: attempt === 0 ? 1 : 2 };
}

export function transitionPlanAccountClaim(
  state: PlanAccountClaimState,
  event: PlanAccountClaimEvent,
): PlanAccountClaimState {
  switch (event.type) {
    case "answered": {
      if (state.phase !== "sending" || state.lifetime !== event.lifetime || state.attempt !== event.attempt) return state;
      switch (event.outcome) {
        case "claimed":
          return { phase: "claimed" };
        case "refused":
          return { phase: "refused" };
        case "transient":
          return retry(state.lifetime, state.attempt);
        default: {
          const unreachable: never = event.outcome;
          return unreachable;
        }
      }
    }
    case "waited":
      if (state.phase !== "waiting" || state.lifetime !== event.lifetime || state.attempt !== event.attempt) return state;
      return { phase: "sending", lifetime: state.lifetime, attempt: state.attempt };
    case "departed":
      return "lifetime" in state && state.lifetime === event.lifetime ? { phase: "stopped" } : state;
    case "resumed":
      return state.phase === "exhausted" ? { phase: "sending", lifetime: state.lifetime + 1, attempt: 0 } : state;
    case "disposed":
      return "lifetime" in state ? { phase: "stopped" } : state;
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
