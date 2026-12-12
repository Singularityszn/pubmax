import type { Route } from "next";
import { CLASSIC_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";

const RETURN_ORIGIN = "https://pubmax.invalid";
const INVITE_PATH_PREFIX = "/invite/";
const VOTE_PARAM = "vote";
const PLAN_SHORTLIST_VOTE_DOOR_TTL_MS = 30 * 60_000;

export const PLAN_SHORTLIST_VOTE_DOOR_PREFIX = "pubmax:shortlist-vote-door:v1:";

export type PlanShortlistVoteDoorStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type StoredPlanShortlistVote = {
  at: number;
  venueId: string;
  planId: string;
  accountId: string | null;
};

function validVenueId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9:_-]{1,120}$/.test(value);
}

function inviteToken(pathname: string): string | null {
  if (!pathname.startsWith(INVITE_PATH_PREFIX)) return null;
  const token = pathname.slice(INVITE_PATH_PREFIX.length);
  return CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(token) ? token : null;
}

function doorKey(token: string): string | null {
  return CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(token)
    ? `${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${token}`
    : null;
}

function voteParam(search: string): string | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const keys = [...params.keys()];
  const venueId = params.get(VOTE_PARAM);
  return keys.length === 1 && validVenueId(venueId) ? venueId : null;
}

function readMarker(storage: PlanShortlistVoteDoorStorage, key: string): StoredPlanShortlistVote | null {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const marker = JSON.parse(raw) as Partial<StoredPlanShortlistVote> | null;
    if (
      !marker || typeof marker.at !== "number" || !Number.isFinite(marker.at) ||
      !validVenueId(marker.venueId) || typeof marker.planId !== "string" ||
      marker.planId.length === 0 || marker.planId.length > 128 ||
      !(marker.accountId === null || (typeof marker.accountId === "string" && marker.accountId.length > 0 && marker.accountId.length <= 128))
    ) {
      return null;
    }
    return marker as StoredPlanShortlistVote;
  } catch {
    return null;
  }
}

function clearMarker(storage: PlanShortlistVoteDoorStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // A blocked store cannot be relied on to hold a pending choice.
  }
}

/** The invite address that carries one tapped pub through sign-in and handle setup. */
export function planShortlistVoteReturnPath(token: string, venueId: string): Route | null {
  if (!CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(token) || !validVenueId(venueId)) return null;
  return `${INVITE_PATH_PREFIX}${token}?${VOTE_PARAM}=${encodeURIComponent(venueId)}` as Route;
}

/** Accept only one invite token and one shortlist choice. */
export function safePlanShortlistVoteReturnTo(raw: string | null | undefined): Route | null {
  if (typeof raw !== "string") return null;
  const candidate = raw.trim();
  if (
    !candidate.startsWith(INVITE_PATH_PREFIX) || candidate.includes("\\") || candidate.includes("#")
  ) {
    return null;
  }
  try {
    const url = new URL(candidate, RETURN_ORIGIN);
    if (url.origin !== RETURN_ORIGIN || url.hash) return null;
    const token = inviteToken(url.pathname);
    const venueId = voteParam(url.search);
    if (!token || !venueId) return null;
    return planShortlistVoteReturnPath(token, venueId);
  } catch {
    return null;
  }
}

/** Record the exact choice. A successful read back proves storage accepted it. */
export function markPlanShortlistVoteDoorTaken(
  storage: PlanShortlistVoteDoorStorage | null,
  token: string,
  planId: string,
  venueId: string,
  accountId: string | null,
  now: number,
): boolean {
  const key = doorKey(token);
  if (
    !storage || !key || typeof planId !== "string" || planId.length === 0 || planId.length > 128 ||
    !validVenueId(venueId) || !(accountId === null || (typeof accountId === "string" && accountId.length > 0 && accountId.length <= 128))
  ) {
    return false;
  }
  const raw = JSON.stringify({ at: now, venueId, planId, accountId } satisfies StoredPlanShortlistVote);
  try {
    storage.setItem(key, raw);
    return storage.getItem(key) === raw;
  } catch {
    return false;
  }
}

/** Return a choice only when the URL, invite, plan and first signed-in account match. */
export function pendingPlanShortlistVote(
  search: string,
  token: string,
  planId: string | null,
  accountId: string | null,
  storage: PlanShortlistVoteDoorStorage | null,
  now: number = Date.now(),
): string | null {
  const key = doorKey(token);
  const venueId = voteParam(search);
  if (!key || !storage || !venueId || !accountId) return null;

  const marker = readMarker(storage, key);
  if (!marker) {
    clearMarker(storage, key);
    return null;
  }
  if (
    now < marker.at || now - marker.at >= PLAN_SHORTLIST_VOTE_DOOR_TTL_MS ||
    marker.venueId !== venueId || (planId !== null && marker.planId !== planId) ||
    (marker.accountId !== null && marker.accountId !== accountId)
  ) {
    clearMarker(storage, key);
    return null;
  }
  if (marker.accountId === null) {
    const bound = JSON.stringify({ ...marker, accountId } satisfies StoredPlanShortlistVote);
    try {
      storage.setItem(key, bound);
      if (storage.getItem(key) === bound) return venueId;
    } catch {
      // A choice that cannot bind to one account cannot authorize a return.
    }
    clearMarker(storage, key);
    return null;
  }
  return venueId;
}

/** Remove the consumed or cancelled choice from the address. */
export function withoutPlanShortlistVote(search: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  params.delete(VOTE_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** Remove the one-shot marker after success, cancellation or an invalid invite. */
export function clearPlanShortlistVoteDoor(
  storage: PlanShortlistVoteDoorStorage | null,
  token: string,
): void {
  const key = doorKey(token);
  if (storage && key) clearMarker(storage, key);
}

/** Check a handle-claim return before skipping optional account setup steps. */
export function hasPendingPlanShortlistVoteClaimReturn(
  rawUrl: string,
  storage: PlanShortlistVoteDoorStorage | null,
  accountId: string | null,
  now: number = Date.now(),
): boolean {
  try {
    const returnTo = new URL(rawUrl, RETURN_ORIGIN).searchParams.get("returnTo");
    const safeReturn = safePlanShortlistVoteReturnTo(returnTo);
    if (!safeReturn) return false;
    const url = new URL(safeReturn, RETURN_ORIGIN);
    const token = inviteToken(url.pathname);
    return !!token && !!pendingPlanShortlistVote(url.search, token, null, accountId, storage, now);
  } catch {
    return false;
  }
}
