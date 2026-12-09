import type { Route } from "next";
import { HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";

/** What the planner page shows: the planner itself, or the one step before it. */
export type PlanAccountGateState = "planner" | "sign-in" | "claim" | "pending" | "unavailable";

export type PlanAccountGateInput = {
  signedIn: boolean;
  signedOut: boolean;
  identityResolved: boolean;
  identityUnavailable: boolean;
  /** The live account's handle, from the server read. */
  handle: string | null;
  userId: string | null;
  /** The account this device's stored identity is stamped for. */
  deviceOwner: string | null;
  /** The handle stored on this device. */
  deviceHandle: string;
};

/**
 * A crawl goes out under a handle, so the planner opens only for an account
 * that has one. A stored handle opens it before the server read only when the
 * device is stamped for this same account: another account's handle never does.
 */
export function planAccountGate(input: PlanAccountGateInput): PlanAccountGateState {
  if (input.signedIn && input.handle) return "planner";
  if (
    input.signedIn &&
    !input.identityResolved &&
    input.userId &&
    input.deviceOwner === input.userId &&
    input.deviceHandle
  ) {
    return "planner";
  }
  if (input.signedOut) return "sign-in";
  if (input.identityUnavailable) return "unavailable";
  if (input.signedIn && input.identityResolved) return "claim";
  return "pending";
}

export function planSignInHref(plannerPath: string): Route {
  return `/login?from=${encodeURIComponent(plannerPath)}` as Route;
}

export function planHandleClaimHref(plannerPath: string): Route {
  return `${HANDLE_CLAIM_NEXT}?returnTo=${encodeURIComponent(plannerPath)}` as Route;
}
