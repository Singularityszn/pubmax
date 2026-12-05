import type { PushPlatform } from "@/lib/pushTokenStore";

/** The auth session that this tab registers Plan alerts for, with its server-issued generations once loaded. */
export type PlanPushSession =
  | { readonly phase: "signed-out" }
  | { readonly phase: "unready"; readonly userId: string; readonly sessionId: string | null }
  | { readonly phase: "ready"; readonly userId: string; readonly sessionId: string; readonly generations: ReadonlyMap<string, number> };

export type PlanPushSessionEvent =
  | { type: "session-changed"; userId: string | null; sessionId: string | null; generations: ReadonlyMap<string, number> | null }
  | { type: "generations-reset"; userId: string; sessionId: string; generations: ReadonlyMap<string, number> }
  | { type: "generation-confirmed"; userId: string; sessionId: string; token: string; generation: number };

export const SIGNED_OUT_PLAN_PUSH_SESSION: PlanPushSession = { phase: "signed-out" };

export function planPushSessionKey(userId: string | null, sessionId: string | null): string | null {
  return userId && sessionId ? `${userId}:${sessionId}` : null;
}

function keyOf(session: PlanPushSession): string | null {
  return session.phase === "signed-out" ? null : planPushSessionKey(session.userId, session.sessionId);
}

function owns(session: PlanPushSession, userId: string, sessionId: string): boolean {
  return session.phase !== "signed-out" && session.userId === userId && session.sessionId === sessionId;
}

export function transitionPlanPushSession(session: PlanPushSession, event: PlanPushSessionEvent): PlanPushSession {
  switch (event.type) {
    case "session-changed": {
      const key = planPushSessionKey(event.userId, event.sessionId);
      if (keyOf(session) === key) return session;
      if (!event.userId) return SIGNED_OUT_PLAN_PUSH_SESSION;
      return key && event.sessionId && event.generations
        ? { phase: "ready", userId: event.userId, sessionId: event.sessionId, generations: event.generations }
        : { phase: "unready", userId: event.userId, sessionId: event.sessionId };
    }
    case "generations-reset":
      if (!owns(session, event.userId, event.sessionId)) return session;
      return { phase: "ready", userId: event.userId, sessionId: event.sessionId, generations: event.generations };
    case "generation-confirmed": {
      // A confirmation for another account or another auth session changes nothing.
      if (session.phase !== "ready" || !owns(session, event.userId, event.sessionId)) return session;
      const generations = new Map(session.generations);
      generations.set(event.token, event.generation);
      return { ...session, generations };
    }
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

/**
 * The device's Plan alert binding. `off` keeps the token so a later opt-in or detach can find it.
 * `renewing` still delivers while a rotated or re-sent token waits for the server to confirm it.
 */
export type PlanPushBinding = {
  readonly phase: "off" | "renewing" | "on";
  readonly token: string;
  readonly platform: PushPlatform;
  readonly userId: string;
  readonly sessionId: string;
  readonly sequence: number;
};

type Attempt = { token: string; userId: string; sequence: number };

export type PlanPushBindingEvent =
  | ({ type: "registration-started"; platform: PushPlatform; sessionId: string } & Attempt)
  | ({ type: "registration-confirmed" } & Attempt)
  | { type: "release-started"; sequence: number }
  | ({ type: "release-confirmed"; keep: boolean } & Attempt)
  | { type: "token-rotated"; token: string }
  | { type: "account-deleted"; userId: string };

/** The binding still belongs to this attempt: no newer write, token or account replaced it. */
export function isPlanPushAttempt(binding: PlanPushBinding | null, attempt: Attempt): binding is PlanPushBinding {
  return binding?.token === attempt.token && binding.userId === attempt.userId && binding.sequence === attempt.sequence;
}

export function transitionPlanPushBinding(binding: PlanPushBinding | null, event: PlanPushBindingEvent): PlanPushBinding | null {
  switch (event.type) {
    case "registration-started":
      return {
        phase: binding && binding.phase !== "off" ? "renewing" : "off",
        token: event.token, platform: event.platform, userId: event.userId, sessionId: event.sessionId, sequence: event.sequence,
      };
    case "registration-confirmed":
      // A response for an older attempt, another token or another account changes nothing.
      return isPlanPushAttempt(binding, event) ? { ...binding, phase: "on" } : binding;
    case "release-started":
      return binding ? { ...binding, sequence: event.sequence } : binding;
    case "release-confirmed":
      if (!isPlanPushAttempt(binding, event)) return binding;
      return event.keep ? { ...binding, phase: "off" } : null;
    case "token-rotated":
      return binding && binding.phase !== "off" ? { ...binding, token: event.token, phase: "renewing" } : binding;
    case "account-deleted":
      return binding?.userId === event.userId ? null : binding;
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

/** The binding delivers Plan alerts to this account in this auth session. */
export function planPushDelivers(binding: PlanPushBinding | null, userId: string, sessionId: string | null): boolean {
  return binding?.userId === userId && binding.sessionId === sessionId && binding.phase !== "off";
}

/** A new registration may take over the binding: same account and session, and the same token unless alerts are off. */
export function planPushCanReplace(binding: PlanPushBinding, userId: string, sessionId: string, token: string): boolean {
  return binding.userId === userId && binding.sessionId === sessionId && (binding.token === token || binding.phase === "off");
}

const PLATFORMS: readonly string[] = ["web", "ios", "android"];

/** Reads the stored binding. Older devices stored `enabled` without `registered`, which reads as `on`. */
export function parsePlanPushBinding(value: unknown): PlanPushBinding | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.token !== "string" || typeof row.userId !== "string" || typeof row.sessionId !== "string" || !PLATFORMS.includes(String(row.platform))) return null;
  if (typeof row.enabled !== "boolean" || (row.registered !== undefined && typeof row.registered !== "boolean")) return null;
  if (!Number.isSafeInteger(row.sequence) || (row.sequence as number) < 1) return null;
  const phase = !row.enabled ? "off" : row.registered === false ? "renewing" : "on";
  return { phase, token: row.token, platform: row.platform as PushPlatform, userId: row.userId, sessionId: row.sessionId, sequence: row.sequence as number };
}

/** Writes the stored shape that every open tab, including one on an older build, can read. */
export function serialisePlanPushBinding(binding: PlanPushBinding): string {
  const { phase, ...rest } = binding;
  return JSON.stringify({ ...rest, enabled: phase !== "off", registered: phase === "on" });
}
