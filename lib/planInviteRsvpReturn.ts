// The way back to a crawl invite through sign-in and the handle claim.
//
// An invite reply belongs to an account with a handle. A signed-out or
// handle-less person who taps Going or Maybe leaves for the account door and
// comes back to `/invite/<token>?rsvp=<status>`. The flag alone is no consent,
// because anyone can share a link that carries it, so the reply is sent only
// when this device also holds a live door marker for the same invite
// (lib/doorMarker.ts).

import type { Route } from "next";
import { consumeDoorTaken, type DoorMarkerStorage } from "@/lib/doorMarker";
import { isPublicRsvpStatus, RSVP_STATUSES } from "@/lib/planInvite";
import { CLASSIC_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";

type PublicRsvpStatus = (typeof RSVP_STATUSES)[number];

const RETURN_ORIGIN = "https://pubmax.invalid";
const INVITE_PATH_PREFIX = "/invite/";
const RSVP_PARAM = "rsvp";

/** How long a tap on Going or Maybe waits for the sign-in to come back. */
const PLAN_INVITE_RSVP_DOOR_TTL_MS = 30 * 60_000;

/** Sign-out clears every marker under this prefix (lib/deviceAccountIdentity.ts). */
export const PLAN_INVITE_RSVP_DOOR_PREFIX = "pubmax:invite-rsvp-door:v1:";

function inviteToken(pathname: string): string | null {
  if (!pathname.startsWith(INVITE_PATH_PREFIX)) return null;
  const token = pathname.slice(INVITE_PATH_PREFIX.length);
  return CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(token) ? token : null;
}

/** The reply a search string carries: exactly one `rsvp=going|maybe`, or null. */
function rsvpParam(search: string): PublicRsvpStatus | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const keys = [...params.keys()];
  const status = params.get(RSVP_PARAM);
  return keys.length === 1 && isPublicRsvpStatus(status) ? status : null;
}

/** A classic invite page, with at most one `?rsvp=going|maybe`, or null. */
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
export function planInviteRsvpReturnPath(token: string, status: PublicRsvpStatus | null): Route | null {
  return safePlanInviteRsvpReturnTo(
    `${INVITE_PATH_PREFIX}${token}${status ? `?${RSVP_PARAM}=${status}` : ""}`,
  );
}

function doorKey(token: string): string | null {
  return CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(token) ? `${PLAN_INVITE_RSVP_DOOR_PREFIX}${token}` : null;
}

/** Record that this device tapped a reply for this invite and left to sign in. */
export function markPlanInviteRsvpDoorTaken(storage: DoorMarkerStorage | null, token: string, status: PublicRsvpStatus, now: number): void {
  const key = doorKey(token);
  if (!storage || !key) return;
  try {
    storage.setItem(key, JSON.stringify({ at: now, status }));
  } catch {
    return;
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
 * The reply to send now: the address must carry it AND this device must hold a
 * live marker for this invite. The marker is consumed, so it acts once.
 */
export function takePendingPlanInviteRsvp(
  search: string,
  token: string,
  storage: DoorMarkerStorage | null,
  now: number,
): PublicRsvpStatus | null {
  const status = rsvpParam(search);
  if (!status) return null;
  const key = doorKey(token);
  if (!storage || !key) return null;
  try {
    const marker = JSON.parse(storage.getItem(key) ?? "null") as { status?: unknown } | null;
    if (marker?.status !== status) return null;
  } catch {
    return null;
  }
  return consumeDoorTaken(storage, key, now, PLAN_INVITE_RSVP_DOOR_TTL_MS) ? status : null;
}
