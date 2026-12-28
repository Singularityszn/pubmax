// The way back to a crawl invite through sign-in and the handle claim.
//
// An invite reply belongs to an account with a handle. A signed-out or
// handle-less person who taps a reply leaves for the account door and
// comes back to `/invite/<token>?rsvp=<status>`. The flag alone is no consent,
// because anyone can share a link that carries it, so the reply is sent only
// when this device also holds a live door marker for the same invite
// (lib/doorMarker.ts).

import type { Route } from "next";
import { consumeDoorTaken, peekDoorTaken, type DoorMarkerStorage } from "@/lib/doorMarker";
import { isRsvpStatus, type RsvpStatus } from "@/lib/planInvite";
import { CLASSIC_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";

const RETURN_ORIGIN = "https://pubmax.invalid";
const INVITE_PATH_PREFIX = "/invite/";
const RSVP_PARAM = "rsvp";

/** How long a tap on a reply waits for the sign-in to come back. */
const PLAN_INVITE_RSVP_DOOR_TTL_MS = 30 * 60_000;

import { PLAN_INVITE_RSVP_DOOR_PREFIX } from "@/lib/planStorageKeys";

function inviteToken(pathname: string): string | null {
  if (!pathname.startsWith(INVITE_PATH_PREFIX)) return null;
  const token = pathname.slice(INVITE_PATH_PREFIX.length);
  return CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(token) ? token : null;
}

/** The reply a search string carries: exactly one `rsvp=going|maybe|declined`, or null. */
function rsvpParam(search: string): RsvpStatus | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const keys = [...params.keys()];
  const status = params.get(RSVP_PARAM);
  return keys.length === 1 && isRsvpStatus(status) ? status : null;
}

/** A classic invite page, with at most one `?rsvp=going|maybe|declined`, or null. */
export function safePlanInviteRsvpReturnTo(raw: string | null | undefined): Route | null {
  if (typeof raw !== "string") return null;
  const candidate = raw.trim();
  if (
    !candidate.startsWith(INVITE_PATH_PREFIX) ||
    candidate.includes("\\") ||
    candidate.includes("#")
  ) {
    return null;
  }
  try {
    const url = new URL(candidate, RETURN_ORIGIN);
    if (url.origin !== RETURN_ORIGIN || url.hash) return null;
    const token = inviteToken(url.pathname);
    if (!token) return null;
    if (!url.search) return `${INVITE_PATH_PREFIX}${token}` as Route;
    const status = rsvpParam(url.search);
    return status ? (`${INVITE_PATH_PREFIX}${token}?${RSVP_PARAM}=${status}` as Route) : null;
  } catch {
    return null;
  }
}

/** The address the account doors return to, carrying the tapped reply. Null for a token that is not a classic invite. */
export function planInviteRsvpReturnPath(token: string, status: RsvpStatus | null): Route | null {
  return safePlanInviteRsvpReturnTo(
    `${INVITE_PATH_PREFIX}${token}${status ? `?${RSVP_PARAM}=${status}` : ""}`,
  );
}

function doorKey(token: string): string | null {
  return CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(token) ? `${PLAN_INVITE_RSVP_DOOR_PREFIX}${token}` : null;
}

/** Record that this device tapped a reply for this invite and left to sign in. */
export function markPlanInviteRsvpDoorTaken(storage: DoorMarkerStorage | null, token: string, status: RsvpStatus, now: number, startTime?: string): boolean {
  const key = doorKey(token);
  if (!storage || !key) return false;
  try {
    const marker = JSON.stringify({ at: now, status, start: startTime ? Date.parse(startTime) : undefined });
    storage.setItem(key, marker);
    return storage.getItem(key) === marker;
  } catch {
    return false;
  }
}

/** The search string without the reply flag, for an address that has handled it. */
export function withoutPlanInviteRsvp(search: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  params.delete(RSVP_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** True when the address carries a reply to finish, whoever tapped it. */
export function hasPendingPlanInviteRsvp(search: string): boolean {
  return rsvpParam(search) !== null;
}

/**
 * The reply to send now. The address must carry it, and this device must hold a
 * live marker for this invite. The marker stays until takePendingPlanInviteRsvp.
 */
export function peekPendingPlanInviteRsvp(
  search: string,
  token: string,
  storage: DoorMarkerStorage | null,
  now: number = Date.now(),
  startTime?: string,
): RsvpStatus | null {
  const status = rsvpParam(search);
  if (!status) return null;
  const key = doorKey(token);
  if (!storage || !key) return null;
  try {
    const marker = JSON.parse(storage.getItem(key) ?? "null") as { status?: unknown; start?: unknown } | null;
    if (marker?.status !== status) return null;
    if (marker.start !== (startTime ? Date.parse(startTime) : undefined)) return null;
  } catch {
    return null;
  }
  return peekDoorTaken(storage, key, now, PLAN_INVITE_RSVP_DOOR_TTL_MS) ? status : null;
}

export function takePendingPlanInviteRsvp(search: string, token: string, storage: DoorMarkerStorage | null, now: number, startTime?: string): RsvpStatus | null {
  const status = peekPendingPlanInviteRsvp(search, token, storage, now, startTime);
  const key = doorKey(token);
  return status && consumeDoorTaken(storage, key, now, PLAN_INVITE_RSVP_DOOR_TTL_MS) ? status : null;
}
