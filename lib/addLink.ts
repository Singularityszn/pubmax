// The share-link add surface (/add/<handle>), as a policy rather than a screen.
//
// THE RULE this file exists to keep: an add link is a growth link, so the
// person opening it must end up with an ACCOUNT. Reading the device handle out
// of localStorage was the old bar, and it let a browser that had once carried
// somebody else's handle add a friend under that name. So the surface asks for
// an account first, carries the add-link path through sign-up and sign-in, and
// performs the add itself on the way back.
//
// Everything here is pure: the two doors, the one-shot auto-add predicate and
// every sentence the surface may print. The component (components/social/
// ConfirmFollow.tsx) renders it and the follow route (app/api/profiles/
// [handle]/follow) writes it - neither owns a rule.

import { ADD_LINK_DOOR_PREFIX, ADD_LINK_TOKEN_PARAM, parseAddLinkToken } from "@/lib/addLinkToken";
import type { Route } from "next";
import { profilePath } from "@/lib/appLink";
import type { FollowRelation } from "@/lib/followRelation";
import { arrivalDestination, type ArrivalIntent } from "@/lib/arrivalWelcome";
import { safePubSectionReturnTo } from "@/lib/pubSectionReturn";
import { safePubVisitReturnTo } from "@/lib/pubVisitReturn";
import { displayHandle } from "@/lib/handleDisplay";
import { safePubSaveReturnTo } from "@/lib/pubSaveIntent";
import { safePalChatReturnTo, safePintDropDoorReturnTo, safePlanComposerReturnTo, safeSocialReturnTo } from "@/lib/accountClaimReturnTo";
import { consumeDoorTaken, markDoorTaken, peekDoorTaken, type DoorMarkerStorage } from "@/lib/doorMarker";
import { safeInviteReturnTo } from "@/lib/inviteReturnTo";
import { safePlanInviteRsvpReturnTo } from "@/lib/planInviteRsvpReturn";
import { safeNearReturnTo } from "@/lib/nearReturn";
import { normalizeHandle } from "@/lib/profiles";
import { safePlanActionReturnTo } from "@/lib/planSignIn";

/**
 * The auto-add flag. `?auto=1` says the person is
 * coming BACK from making an account and asked for the add before they left,
 * so the surface performs it rather than showing the button again.
 */
export const ADD_LINK_AUTO_PARAM = "auto";

/** Read `?auto=`. Only an explicit "1" counts, like every other flag here. */
export function parseAddLinkAuto(raw: string | null | undefined): boolean {
  return raw === "1";
}

/** Legacy links remain one-way unless they carry a valid capability shape. */
export function addLinkPath(handle: string, token?: string | null): string | null {
  const target = normalizeHandle(handle);
  if (!target) return null;
  const valid = parseAddLinkToken(token);
  return `/add/${target}${valid ? `?${ADD_LINK_TOKEN_PARAM}=${valid}` : ""}`;
}

export function addLinkReturnTo(handle: string, token?: string | null): string | null {
  const path = addLinkPath(handle, token);
  return path ? safeInviteReturnTo(`${path}${path.includes("?") ? "&" : "?"}auto=1`) : null;
}

/** Where the two doors point. `mode` is the login page's own door parameter. */
function loginHref(mode: "signup" | "signin", returnTo: string): Route {
  const params = new URLSearchParams({ mode, from: returnTo });
  return `/login?${params.toString()}`;
}

export type AddLinkDoors = {
  /** Make an account, then land back and add them. */
  createHref: Route;
  /** Already has an account. Same landing. */
  signInHref: Route;
};

/** Both doors for one target, or null when the handle is not a handle. */
export function addLinkDoors(handle: string, token?: string | null): AddLinkDoors | null {
  const returnTo = addLinkReturnTo(handle, token);
  if (!returnTo) return null;
  return {
    createHref: loginHref("signup", returnTo),
    signInHref: loginHref("signin", returnTo),
  };
}

/**
 * Signup normally opens account setup. An add link must survive in `?returnTo=`
 * until setup completes. The return-path validators below restrict destinations.
 *
 * Plan actions bypass setup through `safePlanActionReturnTo`. Their tab-owned
 * continuation and handle deferral belong to `lib/planSignIn.ts`.
 */
export function addLinkAwareDestination(
  intent: ArrivalIntent,
  from: string | null,
  accountPath: string,
): string {
  const planReturnTo = safePlanActionReturnTo(from);
  if (planReturnTo) return planReturnTo;
  const claimReturnTo = safeInviteReturnTo(from)
    ?? safePubVisitReturnTo(from)
    ?? safePintDropDoorReturnTo(from)
    ?? safePubSaveReturnTo(from)
    ?? safePubSectionReturnTo(from)
    ?? safeSocialReturnTo(from)
    ?? safePalChatReturnTo(from)
    ?? safePlanComposerReturnTo(from)
    ?? safePlanInviteRsvpReturnTo(from)
    ?? safeNearReturnTo(from);
  const claimNext = claimReturnTo
    ? `${accountPath}?returnTo=${encodeURIComponent(claimReturnTo)}`
    : accountPath;
  return arrivalDestination(intent, from, claimNext);
}

export type AddLinkStorage = DoorMarkerStorage;

/** How long a taken door still counts as this device's own return (lib/doorMarker.ts). */
export const ADD_LINK_DOOR_TTL_MS = 30 * 60_000;

function doorMarkerKey(target: string): string | null {
  const handle = normalizeHandle(target);
  return handle ? `${ADD_LINK_DOOR_PREFIX}${handle}` : null;
}

/** Record that this device took a sign-in or create-account door for `target`. */
export function markAddLinkDoorTaken(
  storage: AddLinkStorage | null,
  now: number,
  target: string,
): void {
  markDoorTaken(storage, doorMarkerKey(target), now);
}

/** Peek at a live door marker for `target` without consuming it. */
export function peekAddLinkDoorTaken(
  storage: AddLinkStorage | null,
  now: number,
  target: string,
): boolean {
  return peekDoorTaken(storage, doorMarkerKey(target), now, ADD_LINK_DOOR_TTL_MS);
}

/** Consume a live door marker. One-shot, so a crafted ?auto=1 cannot reuse it. */
export function consumeAddLinkDoorTaken(
  storage: AddLinkStorage | null,
  now: number,
  target: string,
): boolean {
  return consumeDoorTaken(storage, doorMarkerKey(target), now, ADD_LINK_DOOR_TTL_MS);
}

/**
 * Whether the surface should perform the add on this render.
 *
 * ONCE is the whole point, so `attemptedAccountIds` is the guard the component
 * holds in a ref: a re-render, a re-focus or a second effect pass may not write
 * a second time for the same account. Identity is TRI-STATE like everywhere
 * else here - an unresolved session answers nothing, and a viewer with no
 * handle has nothing to add anybody with.
 */
export function shouldAutoAdd(input: {
  auto: boolean;
  accountId: string | null;
  identityResolved: boolean;
  viewerHandle: string | null;
  target: string;
  attemptedAccountIds: ReadonlySet<string>;
  /**
   * This device took a door for THIS target. A crafted third-party ?auto=1
   * never has this.
   */
  doorTaken?: boolean;
}): boolean {
  if (
    !input.auto ||
    !input.doorTaken ||
    !input.accountId ||
    input.attemptedAccountIds.has(input.accountId) ||
    !input.identityResolved
  ) {
    return false;
  }
  const viewer = normalizeHandle(input.viewerHandle ?? "");
  const target = normalizeHandle(input.target);
  if (!viewer || !target) return false;
  return viewer !== target;
}

/**
 * What the analytics rail is told. Never a handle, only which door was taken
 * and how the add went. Both sets are in the registry's own closed value list.
 */
export type AddLinkDoorOutcome = "create" | "signin";
export type AddLinkAddOutcome = "added" | "failed" | "unavailable";

export const ADD_LINK_SURFACE = "add-link";

/** Every sentence the add surface may print. */
export const ADD_LINK_COPY = {
  eyebrow: "Your lot",
  /** The line under the friend's name for somebody with no account yet. */
  accountNeeded:
    "PUBMAXX keeps your lot to your own account, so make one and they go straight in.",
  /** The line for a signed-in drinker who has not added them yet. */
  signedIn:
    "A lot is mutual. Add them, and once they add you back you are each other's lot.",
  /**
   * WHAT BEING SOMEBODY'S LOT REALLY GETS YOU, and it is here because the line
   * above it used to promise something else: "their nights, drops and check-ins
   * land in Your lot". Measured, that list does not exist. The lot feed tab
   * lived on `/feed`, which `next.config.mjs` answers with a permanent redirect
   * to `/social`, and `/social` carries a posts tab and a discover tab and no
   * activity lane at all. `lib/feed.ts` still holds the `friends` filter the tab
   * composed over, so the machinery is real and the SURFACE is not.
   *
   * The roadmap's activity-history layer is the lane that would make the old
   * sentence true, and it is listed after this wave on purpose. Until it lands
   * the add link says what the product keeps: a lot is what opens a private
   * profile, which is the thing this wave actually built.
   */
  lotMeans:
    "There is no feed of everybody's nights here yet. Being someone's lot is what opens a profile they have set to private.",
  /** The line for a signed-in drinker whose friend has already added them. */
  addedYou:
    "They already added you. Add them back and you are each other's lot.",
  /** The line under the receipt once both sides have added each other. */
  mates: "You added each other. You are each other's lot.",
  /** While the add runs on arrival. */
  adding: "Adding them to your lot.",
  /** The session has not answered yet, so nobody is offered a door. */
  checking: "Checking your session.",
  /**
   * The target is gone. A REFUSAL, not a fault: the server says so in its own
   * envelope and this is the line when it said nothing readable, so the surface
   * never invites a retry that cannot land.
   */
  targetGone: "That account isn't here any more.",
  secondaryCta: "I have an account, sign in",
  handleNeeded: "Choose a handle, and they go into your lot.",
  handleCta: "Choose a handle to add them",
} as const;

function addLinkTargetLabel(handle: string, name?: string | null): string {
  return name?.trim() || displayHandle(handle);
}

/** "Create account and add Karan" - the one primary action for a stranger. */
export function addLinkCreateCta(handle: string, name?: string | null): string {
  return `Create account and add ${addLinkTargetLabel(handle, name)}`;
}

/** The receipt heading. */
export function addLinkReceiptTitle(handle: string, name?: string | null): string {
  return `${addLinkTargetLabel(handle, name)} is in your lot.`;
}

/**
 * The receipt line under it. It states the edge that landed and nothing about a
 * list: see `ADD_LINK_COPY.lotMeans`, which the receipt prints beside it.
 */
export const ADD_LINK_RECEIPT_BODY =
  "When they add you back, you are each other's lot.";

/**
 * Whether the add is on the books, and which kind. A tap that just landed it
 * (`done`) makes the pair mates when they had already added the viewer, and the
 * receipt has to say so rather than promise it. With no tap, the two may simply
 * already stand that way when the link opens. Null means the add is still on
 * offer.
 */
export function addLinkLanded(
  tapDone: boolean,
  relation: FollowRelation | null,
): Extract<FollowRelation, "following" | "mates"> | null {
  if (tapDone) {
    return relation === "follows_you" || relation === "mates" ? "mates" : "following";
  }
  return relation === "following" || relation === "mates" ? relation : null;
}

export type AddLinkNextStep = { href: Route; label: string };

/**
 * Where a receipt sends somebody next. Three doors on purpose: the map is the
 * product, a pint is the thing they came for, and the friend they just added is
 * the reason they are here. The message door is the person's OWN profile,
 * because that is where the message control lives - opening a conversation is a
 * write (`POST /api/messages`), never a link.
 */
export function addLinkNextSteps(handle: string): AddLinkNextStep[] {
  const target = normalizeHandle(handle);
  return [
    { href: "/map", label: "Open the map" },
    { href: "/near", label: "Find a pint" },
    ...(target
      ? [{ href: profilePath(target), label: "Send them a message" }]
      : []),
  ];
}
