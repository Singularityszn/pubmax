import type { Route } from "next";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { CITIES, type CityId } from "@/lib/cities";
import { HANDLE_CLAIM_NEXT } from "@/lib/authRedirect";
import { releasePlanActionForHandleClaim } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";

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

export function isComparisonVotePath(path: string): boolean {
  if (!path.startsWith("/plan?")) return false;
  const params = new URL(path, "https://pubmax.invalid").searchParams;
  return params.has("shortlist") && params.has("comparison");
}

export function planHandleClaimHref(plannerPath: string): Route {
  return `${HANDLE_CLAIM_NEXT}?returnTo=${encodeURIComponent(plannerPath)}` as Route;
}

/** A save by an account with no handle goes to the handle claim first, then back to this planner. */
export function planHandleClaimBeforeSave(userId: string, plannerPath: string): Route {
  releasePlanActionForHandleClaim(safeSessionStorage(), userId);
  return planHandleClaimHref(plannerPath);
}

export function planPubReturnPath(path: string, intent: { acceptedVenueId: string; cityId: CityId } | null): string {
  if (!intent) return path;
  const url = new URL(path, "https://pubmax.invalid");
  if (url.searchParams.has("add")) return path;
  url.searchParams.set("add", intent.acceptedVenueId);
  url.searchParams.set("addCity", intent.cityId);
  return `${url.pathname}${url.search}`;
}

export function planPubReturn(path: string): { venueId: string; cityId: CityId } | null {
  const url = new URL(path, "https://pubmax.invalid");
  const ids = url.searchParams.getAll("add");
  const cities = url.searchParams.getAll("addCity");
  const venueId = ids[0];
  const cityId = cities[0];
  if (url.pathname !== "/plan" || ids.length !== 1 || cities.length !== 1 || !venueId || !cityId
    || !/^[A-Za-z0-9:_-]{1,128}$/.test(venueId) || !Object.hasOwn(CITIES, cityId)
    || (cityIdFromVenueId(venueId) && cityIdFromVenueId(venueId) !== cityId)) return null;
  return { venueId, cityId: cityId as CityId };
}
