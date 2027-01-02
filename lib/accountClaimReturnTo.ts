import { safeVibesListingReturnTo } from "@/lib/vibesHref";
import { safeNearReturnTo } from "@/lib/nearReturn";
import type { Route } from "next";
import { PINT_DROP_SIGN_IN_RETURN_PARAM } from "@/lib/pintDropSignInKeys";
import { parseCityId } from "@/lib/cities";
import { isMapLensDrinkCategory } from "@/lib/drinks";
import { HANDLE_MAX } from "@/lib/handleNormalize";
import { safeInviteReturnTo } from "@/lib/inviteReturnTo";
import { isPlanId } from "@/lib/planId";
import { CLASSIC_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";
import { safePlanInviteRsvpReturnTo } from "@/lib/planInviteRsvpReturn";
import { safePlanShortlistVoteReturnTo } from "@/lib/planShortlistVoteReturn";
import { safeTableRequestReturnTo } from "@/lib/tableRequestIntent";
import { safeLeagueInviteReturnTo } from "@/lib/leagueInvite";
import { safeMessagesViewReturnTo } from "@/lib/messageVenueId";
import { safeSocialPostPermalink } from "@/lib/socialPostPermalink";
import { parseSocialShellSearch, socialShellHref } from "@/lib/socialShell";
import { parseOutDayWindow } from "@/lib/outListings";
import { parsePlanOccasionIdFromSearch } from "@/lib/planOccasionIds";
import { PLAN_ACTION_RETURN_PARAM, safePlanActionReturnTo } from "@/lib/planSignIn";
import { safePriceContributionReturnTo } from "@/lib/priceContributionIntent";
import { safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { safePriceAlertReturnTo } from "@/lib/priceAlertIntent";
import { safePubSectionReturnTo } from "@/lib/pubSectionReturn";
import { safePubVisitReturnTo } from "@/lib/pubVisitReturn";

const RETURN_ORIGIN = "https://pubmax.invalid";

export function safePalChatReturnTo(raw: string | null | undefined): Route | null {
  if (raw === "/pal/chat") return "/pal/chat";
  const address = /^\/pal\/chat\?([^#\\]*)$/.exec(raw ?? "");
  if (!address) return null;
  const params = new URLSearchParams(address[1]);
  if ([...params.keys()].length !== 1) return null;
  const draft = params.get("draft")?.trim();
  if (!draft || draft.length > 500) return null;
  return `/pal/chat?draft=${encodeURIComponent(draft)}` as Route;
}

export function safePlanReturnTo(raw: string | null | undefined): Route | null {
  const actionReturn = safePlanActionReturnTo(raw);
  if (actionReturn) return actionReturn as Route;
  if (typeof raw !== "string") return null;
  const candidate = raw.trim();
  if (
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.includes("\\") ||
    candidate.includes("?") ||
    candidate.includes("#")
  ) {
    return null;
  }
  try {
    const url = new URL(candidate, RETURN_ORIGIN);
    if (url.origin !== RETURN_ORIGIN || url.search || url.hash) return null;
    const planId = url.pathname.slice("/plan/".length);
    return url.pathname.startsWith("/plan/") && isPlanId(planId)
      ? (url.pathname as Route)
      : null;
  } catch {
    return null;
  }
}

const PLAN_COMPOSER_RETURN_MAX = 1000;

/** The planner itself, with the handoff it was opened with (?query=, ?occasion= and the rest). */
export function safePlanComposerReturnTo(raw: string | null | undefined): Route | null {
  if (typeof raw !== "string") return null;
  const candidate = raw.trim();
  if (
    candidate.length > PLAN_COMPOSER_RETURN_MAX ||
    !candidate.startsWith("/plan") ||
    candidate.includes("\\") ||
    candidate.includes("#")
  ) {
    return null;
  }
  try {
    const url = new URL(candidate, RETURN_ORIGIN);
    if (url.origin !== RETURN_ORIGIN || url.pathname !== "/plan" || url.hash || url.searchParams.has(PLAN_ACTION_RETURN_PARAM)) return null;
    return `/plan${url.search}` as Route;
  } catch {
    return null;
  }
}

const PINT_DROP_DOOR_KEYS = new Set(["sel", "log", "price", "drink", PINT_DROP_SIGN_IN_RETURN_PARAM]);

/**
 * The Pint Drop composer's own door (`pintDropDoorHref` in lib/landingHero.ts):
 * one pub, the log intent, and the figure the drinker set, in the two-decimal
 * form that builder writes. "Sign in to post" carries it, so a new account
 * returns to the same composer whichever login door it took.
 */
export function safePintDropDoorReturnTo(raw: string | null | undefined): Route | null {
  const address = /^(\/map(?:\/([a-z]+))?)\?([^#\\]*)$/.exec(raw ?? "");
  if (!address || (address[2] && !parseCityId(address[2]))) return null;
  const params = new URLSearchParams(address[3]);
  const keys = [...params.keys()];
  if (keys.some((key) => !PINT_DROP_DOOR_KEYS.has(key)) || new Set(keys).size !== keys.length) return null;
  const venueId = params.get("sel");
  const price = params.get("price");
  const token = params.get(PINT_DROP_SIGN_IN_RETURN_PARAM);
  const drink = params.get("drink");
  if (!venueId || !/^[\w:-]{1,200}$/.test(venueId) || params.get("log") !== "1") return null;
  if (price !== null && (!/^\d{1,4}\.\d{2}$/.test(price) || Number(price) <= 0)) return null;
  if (token !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)) return null;
  if (drink !== null && !isMapLensDrinkCategory(drink)) return null;
  const door = new URLSearchParams({ sel: venueId, log: "1", ...(price === null ? {} : { price }) });
  if (token !== null) door.set(PINT_DROP_SIGN_IN_RETURN_PARAM, token);
  if (drink !== null) door.set("drink", drink);
  return `${address[1]}?${door.toString()}` as Route;
}

/** A page the claim surface may hand a new account back to, or null. */
function accountClaimReturnTo(raw: string | null | undefined): Route | null {
  return safeInviteReturnTo(raw)
    ?? safePlanReturnTo(raw)
    ?? safePlanComposerReturnTo(raw)
    ?? safePlanShortlistVoteReturnTo(raw)
    ?? safePlanInviteRsvpReturnTo(raw)
    ?? safeTableRequestReturnTo(raw)
    ?? safePintDropDoorReturnTo(raw)
    ?? (safePriceContributionReturnTo(raw) as Route | null)
    ?? safePriceAlertReturnTo(raw)
    ?? safePubVisitReturnTo(raw)
    ?? safePubSaveReturnTo(raw)
    ?? safePubSectionReturnTo(raw)
    ?? safeSocialReturnTo(raw)
    ?? safePalChatReturnTo(raw)
    ?? safeNearReturnTo(raw);
}

const STILL_TRUE_CREW_PATH = /^\/social\/crews\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isCrewPagePath(pathname: string | null): boolean {
  return STILL_TRUE_CREW_PATH.test(pathname ?? "");
}

const SOCIAL_ACCOUNT_PATH = new RegExp(
  String.raw`^/(?:activity|today|tonight|messages(?:/[\w-]{1,100})?|social/leagues(?:/[\w-]{1,100})?|u/[a-z0-9_]{1,${HANDLE_MAX}}/people/(?:followers|following))$`,
);

function safeWholeSocialAddress(raw: string | null | undefined): Route | null {
  return safeVibesListingReturnTo(raw)
    ?? safeLeagueInviteReturnTo(raw)
    ?? safeStillTrueReturnTo(raw)
    ?? safeMessagesViewReturnTo(raw)
    ?? safeSocialPostPermalink(raw ?? "");
}

function validOutingReturn(params: URLSearchParams) {
  const gather = params.get("gather") ?? "";
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  if (gather === "new") return params.size === 1;
  if (gather === "all") return params.size === 1 || (params.size === 2 && uuid.test(params.get("club") ?? ""));
  return uuid.test(gather.replace(/-\d{4}-\d{2}-\d{2}$/, ""))
    && (params.size === 1 || (params.size === 2 && params.get("registration") === "1"));
}

export function safeSocialReturnTo(raw: string | null | undefined): Route | null {
  const existing = safeWholeSocialAddress(raw);
  if (existing) return existing;
  const address = /^(\/[\w/-]+)(?:\?([^#\\]*))?$/.exec(raw ?? "");
  if (!address) return null;
  const [, path = "", query] = address;
  if (path === "/social") {
    const state = parseSocialShellSearch(query ?? "");
    return state.valid ? socialShellHref(state) : null;
  }
  if (path === "/tonight" && query) {
    const params = new URLSearchParams(query);
    const keys = [...params.keys()];
    if (new Set(keys).size !== keys.length) return null;
    if (params.has("gather")) return validOutingReturn(params) ? `/tonight?${params.toString()}` as Route : null;
    for (const [key, value] of params) {
      if (key === "day" && (parseOutDayWindow(value) === value || /^\d{4}-\d\d-\d\d$/.test(value))) continue;
      if (key === "city" && parseCityId(value) === value) continue;
      if (key === "to" && /^[a-z-]{1,60}$/.test(value)) continue;
      if (key === "place" && /^[^<>\\]{1,120}$/.test(value)) continue;
      if ((key === "lat" || key === "lng") && /^-?\d{1,3}(?:\.\d+)?$/.test(value)) continue;
      if (key === "occasion" && parsePlanOccasionIdFromSearch(params.toString()) === value) continue;
      if (key === "mode" && value === "last-orders") continue;
      if ((key === "category" || key === "vibe") && /^[a-z-]{1,30}$/.test(value)) continue;
      if (key === "joinable" && value === "1") continue;
      return null;
    }
    return `/tonight?${params.toString()}` as Route;
  }
  if (!query && (SOCIAL_ACCOUNT_PATH.test(path) || path === "/social/leaderboard" || STILL_TRUE_CREW_PATH.test(path))) {
    return path as Route;
  }
  const crew = /^crew=([\w-]+)$/.exec(query ?? "")?.[1];
  if (path === "/social/leaderboard" && crew && STILL_TRUE_CREW_PATH.test(`/social/crews/${crew}`)) {
    return `/social/leaderboard?crew=${crew}`;
  }
  const share = /^share=([\w-]+)$/.exec(query ?? "")?.[1];
  return STILL_TRUE_CREW_PATH.test(path) && share && CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(share)
    ? `${path}?share=${share}` as Route : null;
}

export function socialHandleClaimHref(returnTo: string): Route {
  return `/u/you?returnTo=${encodeURIComponent(safeSocialReturnTo(returnTo) ?? "/social")}` as Route;
}

/**
 * The one-pub night's return. Same shape as the Pint Drop door (#2802): the
 * page the person was on, plus the one flag that they already tapped.
 */
function safeStillTrueReturnTo(raw: string | null | undefined): Route | null {
  if (typeof raw !== "string") return null;
  const candidate = raw.trim();
  if (
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.includes("\\") ||
    candidate.includes("#")
  ) {
    return null;
  }
  try {
    const url = new URL(candidate, RETURN_ORIGIN);
    if (url.origin !== RETURN_ORIGIN || url.hash || !STILL_TRUE_CREW_PATH.test(url.pathname)) {
      return null;
    }
    const keys = [...url.searchParams.keys()];
    const share = url.searchParams.get("share");
    const invitation = url.searchParams.get("invitation");
    if (new Set(keys).size !== keys.length) return null;
    if (invitation && STILL_TRUE_CREW_PATH.test(`/social/crews/${invitation}`)) {
      if (keys.length === 1) return `${url.pathname}?invitation=${invitation}` as Route;
      if (keys.length === 2 && share && CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(share)) {
        return `${url.pathname}?invitation=${invitation}&share=${share}` as Route;
      }
    }
    if (!stillTrueJoinPending(url.search)) return null;
    return `${url.pathname}?there=1${share ? `&share=${share}` : ""}` as Route;
  } catch {
    return null;
  }
}

/** How long a tap on "I'll be there" waits for the sign-in to come back. */
export const STILL_TRUE_DOOR_TTL_MS = 30 * 60_000;

/**
 * The device marker for one night's tap (lib/doorMarker.ts). The return flag
 * alone is no consent: anyone can share a link that carries it.
 */
export function stillTrueDoorKey(crewId: string): string | null {
  return STILL_TRUE_CREW_PATH.test(`/social/crews/${crewId}`) ? `pubmax:still-true-door:v1:${crewId.toLowerCase()}` : null;
}

/** True for the return flag with an optional crawl share token. */
export function stillTrueJoinPending(search: string): boolean {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const share = params.get("share");
  return params.get("there") === "1" && [...params.keys()].length === (share === null ? 1 : 2)
    && (share === null || CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(share));
}

/** Email-link door after the tap. Null when the crew id is not a crew id. */
export function crawlJoinSignInHref(crewId: string, query = "there=1"): Route | null {
  const back = safeStillTrueReturnTo(`/social/crews/${crewId}?${query}`);
  if (!back) return null;
  return `/login?mode=signin&from=${encodeURIComponent(back)}` as Route;
}

export function accountClaimReturnToFromUrl(rawUrl: string): Route | null {
  try {
    return accountClaimReturnTo(new URL(rawUrl).searchParams.get("returnTo"));
  } catch {
    return null;
  }
}
