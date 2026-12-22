import type { Route } from "next";

import { safePlanReturnTo } from "@/lib/accountClaimReturnTo";
import type { ArrivalIntent } from "@/lib/arrivalWelcome";
import { safePubVisitReturnTo } from "@/lib/pubVisitReturn";
import { parseCityId } from "@/lib/cities";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { formatSelectionHint, parseSelectionHint } from "@/lib/mapSelectionHistory";
import { PLAN_ACTION_RETURN_PARAM } from "@/lib/planSignIn";
import { safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { signInReason } from "@/lib/signInReason";

/** Planner pages that only an account can use. A guest sent back there meets the same sign-in ask. */
const ACCOUNT_ONLY_PLAN_PARAMS = ["shortlist", "meeting"];

/** The plan or draft a guest came from, without the action or share that asked for sign-in. */
function guestPlanHref(from: string | null): Route | null {
  const path = from?.split(/[?#]/)[0];
  if (path !== "/plan") return safePlanReturnTo(path);
  const url = new URL(from ?? "", "https://pubmax.invalid");
  if (ACCOUNT_ONLY_PLAN_PARAMS.some((key) => url.searchParams.has(key))) return null;
  url.searchParams.delete(PLAN_ACTION_RETURN_PARAM);
  return `/plan${url.search}${url.hash === "#share" ? "" : url.hash}` as Route;
}

/** Reopen the selection without replaying the action that asked for sign-in. */
export function guestBrowseHref(from: string | null): Route {
  const visit = safePubVisitReturnTo(from);
  if (visit) return visit.split("?")[0] as Route;
  if (from?.startsWith("/pubs/") && safePubSaveReturnTo(from)) return from.split("?")[0] as Route;
  const plan = guestPlanHref(from);
  if (plan) return plan;
  const match = /^\/map(?:\/([a-z]+))?(?:\?([^#]*))?(?:#.*)?$/.exec(from ?? "");
  if (!match) return "/map";
  const city = match[1] ? parseCityId(match[1]) : "london";
  if (!city) return "/map";
  const search = match[2] ?? "";
  const selections = new URLSearchParams(search).getAll("sel");
  const id = selections[0];
  if (selections.length !== 1 || !id || !/^[\w:-]{1,200}$/.test(id)) return cityAwareMapPath(city);
  const params = new URLSearchParams({ sel: id });
  const hint = isNationalBaseVenueId(id) ? parseSelectionHint(search) : null;
  if (hint) params.set("at", formatSelectionHint(hint.lat, hint.lng));
  return cityAwareMapPath(city, params);
}

/**
 * What /login says before the live session answers, and what a first-time
 * drinker sees after it does. "Welcome back" is only for a returning session
 * (the welcome-back card or the signed-in card). A cold first paint that
 * borrowed the sign-in door title told first-timers they had been here.
 */

export const LOGIN_FIRST_TIME_TITLE = "Sign in or create your account";

/** The browser tab's title for each door. */
export function loginPageTitle(intent: ArrivalIntent): string {
  return intent === "signup" ? "Create an account" : "Sign in";
}

/** A person whose session on this device ended already has an account, whichever door they came by. */
export function loginPageDoorIntent(intent: ArrivalIntent, returning: boolean): ArrivalIntent {
  return returning ? "signin" : intent;
}

const LOGIN_SIGNED_IN_TITLE = "You are signed in";
const LOGIN_SIGNED_IN_LEAD =
  "Your account is ready. Jump back into the map, or sign out.";

const LOGIN_ADD_ACCOUNT_TITLE = "Add another account";
const LOGIN_ADD_ACCOUNT_LEAD =
  "Sign in to the other account. This device keeps both, and you can switch between them whenever you like.";

/** Supabase's persisted session. The PKCE verifier key is a different suffix. */
const SUPABASE_SESSION_STORAGE_KEY = /^sb-.+-auth-token$/;

/**
 * Whether this reader may already have a session, before the live client has
 * answered. The resume cookie is HttpOnly, so only the server can see it; a
 * provider callback landing (`_authCallback=1` with no `authError`) carries
 * the session in its fragment; the Supabase session lives in localStorage, so
 * only the browser can see that. Any one holds the email door back. A reader
 * with none gets the door on first paint.
 */
export function loginPageHasSessionHint({
  resumeCookie = null,
  authCallback = null,
  authError = null,
  storageKeys = [],
}: {
  resumeCookie?: string | null;
  authCallback?: string | null;
  authError?: string | null;
  storageKeys?: readonly string[];
} = {}): boolean {
  if (resumeCookie) return true;
  if (authCallback === "1" && authError !== "1") return true;
  return storageKeys.some((key) => SUPABASE_SESSION_STORAGE_KEY.test(key));
}

/**
 * Whether the sign-in card's shape stands in while the session resolves.
 *
 * A reader with no session hint gets the email door on first paint instead:
 * the skeleton was the whole wait, and the server can send the field. A hint
 * keeps the skeleton, so a signed-in reader does not see the form flash in
 * front of their card. A keyless build has no card to arrive, so the
 * not-configured notice is the whole answer there and a skeleton would
 * promise something that never comes.
 */
export function loginPageShowsSkeleton({
  sessionKnown,
  hasAuthSurface,
  hasSessionHint,
}: {
  sessionKnown: boolean;
  hasAuthSurface: boolean;
  hasSessionHint: boolean;
}): boolean {
  return !sessionKnown && hasAuthSurface && hasSessionHint;
}

/**
 * Which of the skeleton, the signed-in card and the email door /login paints,
 * and whether the head over them is settled. Adding an account is the ONE case
 * where a live session does not get the signed-in card: the person came here
 * to bring a second account onto this device. A hinted session still
 * resolving is read as live there, so the head over the already-painted form
 * does not change when it answers, and the hint never hides the form they
 * asked for. Everyone else with a hint keeps the skeleton until the session
 * answers. With no hint the form is the first paint, so its head is settled
 * too, and a session that then appears replaces the form with the card. A
 * welcome-back cookie is itself a hint, so that card still waits out the
 * resolve.
 */
export function loginPageGate({
  sessionKnown,
  signedIn,
  addAccount,
  sessionHinted,
  hasAuthSurface,
  returning,
}: {
  sessionKnown: boolean;
  signedIn: boolean;
  addAccount: boolean;
  sessionHinted: boolean;
  hasAuthSurface: boolean;
  /** A welcome-back card the reader has not dismissed for another account. */
  returning: boolean;
}): {
  adding: boolean;
  showSignedIn: boolean;
  headSessionKnown: boolean;
  showSkeleton: boolean;
  showForm: boolean;
} {
  const adding = addAccount && (signedIn || (!sessionKnown && sessionHinted));
  const showSignedIn = signedIn && !adding;
  const hasSessionHint = sessionHinted && !addAccount;
  const showSkeleton = loginPageShowsSkeleton({
    sessionKnown,
    hasAuthSurface,
    hasSessionHint,
  });
  return {
    adding,
    showSignedIn,
    headSessionKnown: sessionKnown || !hasSessionHint,
    showSkeleton,
    showForm:
      !showSignedIn &&
      hasAuthSurface &&
      !showSkeleton &&
      (!sessionKnown || !returning),
  };
}

export function loginPageHeadCopy({
  from,
  sessionKnown,
  adding,
  signedIn,
  returning,
  intent,
  pubName = null,
  door,
}: {
  from?: string | null;
  sessionKnown: boolean;
  adding: boolean;
  signedIn: boolean;
  returning: boolean;
  intent: ArrivalIntent;
  /** The pub that this device recorded at the tap. */
  pubName?: string | null;
  door: { title: string; lead?: string };
}): { title: string; lead?: string } {
  if (adding) {
    return { title: LOGIN_ADD_ACCOUNT_TITLE, lead: LOGIN_ADD_ACCOUNT_LEAD };
  }
  if (signedIn) {
    return { title: LOGIN_SIGNED_IN_TITLE, lead: LOGIN_SIGNED_IN_LEAD };
  }
  if (!sessionKnown) {
    return { title: LOGIN_FIRST_TIME_TITLE };
  }
  const reason = signInReason(from ?? null, pubName);
  if (returning && !(reason.ask === "save" && pubName)) return door;
  if (reason.ask === "general") return intent === "signup" ? door : { title: LOGIN_FIRST_TIME_TITLE };
  if (intent === "signup" && reason.ask === "save") {
    return { title: door.title, lead: `We’ll add ${pubName || "this pub"} to your list once you pick a handle.` };
  }
  if (intent === "signup" && reason.ask !== "visit") return { title: door.title, lead: reason.lead };
  return { title: reason.title, lead: reason.lead };
}
