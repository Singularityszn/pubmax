import type { Route } from "next";
import { CLASSIC_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";

const RETURN_ORIGIN = "https://pubmax.invalid";
const INVITE_PATH_PREFIX = "/invite/";
const VOTE_PARAM = "vote";
const PLAN_SHORTLIST_VOTE_DOOR_TTL_MS = 30 * 60_000;
const STORAGE_VERSION = 1;

export const PLAN_SHORTLIST_VOTE_DOOR_PREFIX = "pubmax:shortlist-vote-door:v1:";

export type PlanShortlistVoteDoorStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type PlanShortlistVoteChoice = {
  at: number;
  venueId: string;
  planId: string;
  accountId: string | null;
};

export type PlanShortlistVoteReturnState =
  | { phase: "idle" }
  | { phase: "loading"; choice: PlanShortlistVoteChoice; accountId: string; requestId: number }
  | { phase: "confirmation"; choice: PlanShortlistVoteChoice; accountId: string; selectedVenueId: string | null }
  | { phase: "submitting"; choice: PlanShortlistVoteChoice | null; accountId: string; venueId: string; requestId: number }
  | { phase: "completed"; accountId: string }
  | { phase: "cancelled"; reason: "invite_closed" | "identity_changed" | "choice_cancelled" };

export type PlanShortlistVoteReturnEvent =
  | { type: "restore_started"; choice: PlanShortlistVoteChoice; accountId: string; requestId: number }
  | { type: "restore_failed"; accountId: string; requestId: number }
  | { type: "fresh_options"; accountId: string; requestId: number; eligibleVenueIds: string[]; confirmed: boolean }
  | { type: "options_refreshed"; accountId: string; eligibleVenueIds: string[]; confirmed: boolean }
  | { type: "choose"; accountId: string; venueId: string; eligibleVenueIds: string[] }
  | { type: "direct_submit"; accountId: string; venueId: string; requestId: number; eligibleVenueIds: string[] }
  | { type: "submit_started"; accountId: string; venueId: string; requestId: number; eligibleVenueIds: string[] }
  | { type: "submit_succeeded"; accountId: string; requestId: number }
  | { type: "submit_failed"; accountId: string; requestId: number }
  | { type: "submission_options"; accountId: string; requestId: number; eligibleVenueIds: string[]; confirmed: boolean }
  | { type: "invite_closed"; accountId: string }
  | { type: "cancel"; accountId: string }
  | { type: "identity_changed"; accountId: string | null };

const IDLE: PlanShortlistVoteReturnState = { phase: "idle" };

function canStartChoice(state: PlanShortlistVoteReturnState): boolean {
  return state.phase === "idle" || state.phase === "completed" ||
    (state.phase === "cancelled" && state.reason !== "invite_closed");
}

function validVenueId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9:_-]{1,120}$/.test(value);
}

function validAccountId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}

function validChoice(value: unknown): value is PlanShortlistVoteChoice {
  if (!value || typeof value !== "object") return false;
  const choice = value as Partial<PlanShortlistVoteChoice>;
  return typeof choice.at === "number" && Number.isFinite(choice.at) &&
    validVenueId(choice.venueId) && typeof choice.planId === "string" &&
    choice.planId.length > 0 && choice.planId.length <= 128 &&
    (choice.accountId === null || validAccountId(choice.accountId));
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

function parseChoice(raw: string | null): PlanShortlistVoteChoice | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as { version?: unknown; phase?: unknown; choice?: unknown } | PlanShortlistVoteChoice;
    if ("version" in value) {
      return value.version === STORAGE_VERSION && value.phase === "saved" && validChoice(value.choice)
        ? value.choice
        : null;
    }
    // Read markers written by the earlier unversioned v1 implementation.
    return validChoice(value) ? value : null;
  } catch {
    return null;
  }
}

function serializeChoice(choice: PlanShortlistVoteChoice): string {
  return JSON.stringify({ version: STORAGE_VERSION, phase: "saved", choice });
}

function choiceIsLive(choice: PlanShortlistVoteChoice, now: number): boolean {
  return now >= choice.at && now - choice.at < PLAN_SHORTLIST_VOTE_DOOR_TTL_MS;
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
  if (!candidate.startsWith(INVITE_PATH_PREFIX) || candidate.includes("\\") || candidate.includes("#")) return null;
  try {
    const url = new URL(candidate, RETURN_ORIGIN);
    if (url.origin !== RETURN_ORIGIN || url.hash) return null;
    const token = inviteToken(url.pathname);
    const venueId = voteParam(url.search);
    return token && venueId ? planShortlistVoteReturnPath(token, venueId) : null;
  } catch {
    return null;
  }
}

/** Read a live saved choice without binding, consuming or deleting it. */
export function readPlanShortlistVoteDoor(
  storage: PlanShortlistVoteDoorStorage | null,
  token: string,
  now: number = Date.now(),
): PlanShortlistVoteChoice | null {
  const key = doorKey(token);
  if (!storage || !key) return null;
  try {
    const choice = parseChoice(storage.getItem(key));
    return choice && choiceIsLive(choice, now) ? choice : null;
  } catch {
    return null;
  }
}

/** Persist one device choice. Read-back proves that storage accepted it. */
export function savePlanShortlistVoteDoor(
  storage: PlanShortlistVoteDoorStorage | null,
  token: string,
  choice: PlanShortlistVoteChoice,
): boolean {
  const key = doorKey(token);
  if (!storage || !key || !validChoice(choice)) return false;
  const raw = serializeChoice(choice);
  try {
    storage.setItem(key, raw);
    return storage.getItem(key) === raw;
  } catch {
    return false;
  }
}

/** Bind an unbound device choice to the account that returned from an account door. */
export function bindPlanShortlistVoteDoor(
  storage: PlanShortlistVoteDoorStorage | null,
  token: string,
  planId: string,
  venueId: string,
  accountId: string,
  now: number = Date.now(),
): PlanShortlistVoteChoice | null {
  const choice = readPlanShortlistVoteDoor(storage, token, now);
  if (
    !choice || choice.planId !== planId || choice.venueId !== venueId ||
    (choice.accountId !== null && choice.accountId !== accountId)
  ) return null;
  const bound = { ...choice, accountId };
  return savePlanShortlistVoteDoor(storage, token, bound) ? bound : null;
}

/** Record the exact choice before leaving for sign-in or handle claim. */
export function markPlanShortlistVoteDoorTaken(
  storage: PlanShortlistVoteDoorStorage | null,
  token: string,
  planId: string,
  venueId: string,
  accountId: string | null,
  now: number,
): boolean {
  return savePlanShortlistVoteDoor(storage, token, { at: now, venueId, planId, accountId });
}

/** Return a choice only when the URL, invite, plan, account and live device marker match. */
export function pendingPlanShortlistVote(
  search: string,
  token: string,
  planId: string | null,
  accountId: string | null,
  storage: PlanShortlistVoteDoorStorage | null,
  now: number = Date.now(),
): string | null {
  if (!accountId) return null;
  const choice = readPlanShortlistVoteDoor(storage, token, now);
  const venueId = voteParam(search);
  if (!choice || !venueId || choice.venueId !== venueId || (planId !== null && choice.planId !== planId)) return null;
  if (choice.accountId !== null && choice.accountId !== accountId) return null;
  return venueId;
}

/** Remove a consumed or cancelled choice from the address. */
export function withoutPlanShortlistVote(search: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  params.delete(VOTE_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** Remove the one-shot marker after success, cancellation or an invalid invite. */
export function clearPlanShortlistVoteDoor(storage: PlanShortlistVoteDoorStorage | null, token: string): void {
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

function ownsRequest(state: PlanShortlistVoteReturnState, accountId: string, requestId: number): state is Extract<PlanShortlistVoteReturnState, { phase: "submitting" }> {
  return state.phase === "submitting" && state.accountId === accountId && state.requestId === requestId;
}

/** Pure, account-fenced lifecycle for restoring and confirming a shortlist vote. */
export function transitionPlanShortlistVoteReturn(
  state: PlanShortlistVoteReturnState,
  event: PlanShortlistVoteReturnEvent,
): PlanShortlistVoteReturnState {
  switch (event.type) {
    case "restore_started":
      return canStartChoice(state) && event.choice.accountId === event.accountId
        ? { phase: "loading", choice: event.choice, accountId: event.accountId, requestId: event.requestId }
        : state;
    case "restore_failed":
      return state.phase === "loading" && state.accountId === event.accountId && state.requestId === event.requestId
        ? IDLE
        : state;
    case "fresh_options":
      if (state.phase !== "loading" || state.accountId !== event.accountId || state.requestId !== event.requestId) return state;
      return event.confirmed
        ? { phase: "cancelled", reason: "invite_closed" }
        : { phase: "confirmation", choice: state.choice, accountId: event.accountId, selectedVenueId: event.eligibleVenueIds.includes(state.choice.venueId) ? state.choice.venueId : null };
    case "options_refreshed":
      if (state.phase !== "confirmation" || state.accountId !== event.accountId) return state;
      return event.confirmed
        ? { phase: "cancelled", reason: "invite_closed" }
        : state.selectedVenueId && !event.eligibleVenueIds.includes(state.selectedVenueId)
          ? { ...state, selectedVenueId: null }
          : state;
    case "choose":
      return state.phase === "confirmation" && state.accountId === event.accountId && event.eligibleVenueIds.includes(event.venueId)
        ? { ...state, selectedVenueId: event.venueId }
        : state;
    case "direct_submit":
      return canStartChoice(state) && event.eligibleVenueIds.includes(event.venueId)
        ? { phase: "submitting", choice: null, accountId: event.accountId, venueId: event.venueId, requestId: event.requestId }
        : state;
    case "submit_started":
      return state.phase === "confirmation" && state.accountId === event.accountId &&
        state.selectedVenueId === event.venueId && event.eligibleVenueIds.includes(event.venueId)
        ? { phase: "submitting", choice: state.choice, accountId: event.accountId, venueId: event.venueId, requestId: event.requestId }
        : state;
    case "submit_succeeded":
      return ownsRequest(state, event.accountId, event.requestId)
        ? { phase: "completed", accountId: event.accountId }
        : state;
    case "submit_failed":
      if (!ownsRequest(state, event.accountId, event.requestId)) return state;
      return state.choice
        ? { phase: "confirmation", choice: state.choice, accountId: state.accountId, selectedVenueId: state.venueId }
        : IDLE;
    case "submission_options":
      if (!ownsRequest(state, event.accountId, event.requestId)) return state;
      if (event.confirmed) return { phase: "cancelled", reason: "invite_closed" };
      if (!state.choice) return IDLE;
      return { phase: "confirmation", choice: state.choice, accountId: state.accountId, selectedVenueId: event.eligibleVenueIds.includes(state.venueId) ? state.venueId : null };
    case "invite_closed":
      return state.phase !== "idle" && state.phase !== "cancelled" && state.accountId === event.accountId
        ? { phase: "cancelled", reason: "invite_closed" }
        : state;
    case "cancel":
      return state.phase === "confirmation" && state.accountId === event.accountId
        ? { phase: "cancelled", reason: "choice_cancelled" }
        : state;
    case "identity_changed":
      return state.phase !== "idle" && state.phase !== "cancelled" && state.accountId !== event.accountId
        ? { phase: "cancelled", reason: "identity_changed" }
        : state;
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
