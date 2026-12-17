/**
 * The Save or Send a person tapped before sign-in, carried through sign-in by
 * the tab that tapped it. lib/planSignIn.ts owns the storage and browser events.
 */
export type PlanContinuation =
  | { phase: "idle" }
  | { phase: "awaiting_sign_in"; at: number; id: string; path: string }
  | { phase: "ready"; userId: string; at: number; id: string; path: string }
  | { phase: "awaiting_save"; userId: string; at: number }
  | { phase: "awaiting_share"; userId: string; at: number; planId: string };

export type PlanContinuationEvent =
  | { type: "signed_in"; userId: string }
  | { type: "returned"; userId: string; path: string; id: string }
  | { type: "saved"; userId: string; planId: string }
  | { type: "shared"; userId: string; planId: string }
  | { type: "claiming_handle"; userId: string };

export const IDLE_PLAN_CONTINUATION: PlanContinuation = { phase: "idle" };
export const PLAN_CONTINUATION_MAX_AGE_MS = 30 * 60_000;
const COMPOSER_PATH = "/plan";

function planPath(planId: string): string {
  return `${COMPOSER_PATH}/${planId}`;
}

/** The tapping tab's way back: only a ready continuation for this exact return. */
export function planContinuationResumes(
  state: PlanContinuation,
  path: string,
  id: string | null,
): state is Extract<PlanContinuation, { phase: "ready" }> {
  return state.phase === "ready" && state.path === path && state.id === id;
}

/** A continuation that is still owed to its account holds back the handle claim. */
export function planContinuationIsOwed(state: PlanContinuation): boolean {
  return state.phase !== "idle" && state.phase !== "awaiting_sign_in";
}

function ownedBy(state: PlanContinuation, userId: string): boolean {
  return "userId" in state && state.userId === userId;
}

export function transitionPlanContinuation(state: PlanContinuation, event: PlanContinuationEvent): PlanContinuation {
  switch (event.type) {
    case "signed_in":
      return state.phase === "awaiting_sign_in"
        ? { phase: "ready", userId: event.userId, at: state.at, id: state.id, path: state.path }
        : state;
    case "returned":
      if (!ownedBy(state, event.userId) || !planContinuationResumes(state, event.path, event.id)) return state;
      return event.path === COMPOSER_PATH
        ? { phase: "awaiting_save", userId: event.userId, at: state.at }
        : { phase: "awaiting_share", userId: event.userId, at: state.at, planId: event.path.slice(COMPOSER_PATH.length + 1) };
    case "saved": {
      if (!ownedBy(state, event.userId)) return state;
      const fromComposer = state.phase === "awaiting_save" || (state.phase === "ready" && state.path === COMPOSER_PATH);
      return fromComposer ? { phase: "awaiting_share", userId: event.userId, at: state.at, planId: event.planId } : state;
    }
    case "shared": {
      if (!ownedBy(state, event.userId)) return state;
      const forPlan = (state.phase === "ready" && state.path === planPath(event.planId))
        || (state.phase === "awaiting_share" && state.planId === event.planId);
      return forPlan ? IDLE_PLAN_CONTINUATION : state;
    }
    case "claiming_handle":
      return ownedBy(state, event.userId) ? IDLE_PLAN_CONTINUATION : state;
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

type StoredContinuation = { at: number; id: string | null; path: string; userId: string };

/** The one serialiser for a signed-in continuation. Null means remove the key. */
export function serializePlanContinuation(state: PlanContinuation): string | null {
  switch (state.phase) {
    case "idle":
    case "awaiting_sign_in":
      return null;
    case "ready":
      return JSON.stringify({ at: state.at, id: state.id, path: state.path, userId: state.userId } satisfies StoredContinuation);
    case "awaiting_save":
      return JSON.stringify({ at: state.at, id: null, path: COMPOSER_PATH, userId: state.userId } satisfies StoredContinuation);
    case "awaiting_share":
      return JSON.stringify({ at: state.at, id: null, path: planPath(state.planId), userId: state.userId } satisfies StoredContinuation);
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

/** Reads this account's continuation. Another account's, a stale one or a broken one is idle. */
export function parsePlanContinuation(raw: string | null, userId: string, now: number): PlanContinuation {
  let stored: Partial<StoredContinuation> | null;
  try { stored = raw ? JSON.parse(raw) as Partial<StoredContinuation> : null; } catch { return IDLE_PLAN_CONTINUATION; }
  if (!stored || stored.userId !== userId || typeof stored.path !== "string" || typeof stored.at !== "number") return IDLE_PLAN_CONTINUATION;
  const { at, path } = stored;
  if (!Number.isFinite(at) || at > now || now - at > PLAN_CONTINUATION_MAX_AGE_MS) return IDLE_PLAN_CONTINUATION;
  if (typeof stored.id === "string") return { phase: "ready", userId, at, id: stored.id, path };
  if (path === COMPOSER_PATH) return { phase: "awaiting_save", userId, at };
  if (path.startsWith(`${COMPOSER_PATH}/`)) return { phase: "awaiting_share", userId, at, planId: path.slice(COMPOSER_PATH.length + 1) };
  return IDLE_PLAN_CONTINUATION;
}
