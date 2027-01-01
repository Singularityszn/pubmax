// Profile ownership decision — pure helpers + shared route gate (user story 31).
//
// THE MODEL (as actually enforced in this codebase): all profile writes go
// through the service-role admin client, which bypasses RLS. So RLS is not the
// gate for the app's own writes — the gate is this server-side decision at the
// API seam. Given the handle being written and (a) whether that handle's stored
// profile is already LINKED to an auth user and (b) the caller's VERIFIED auth
// uid (from a validated JWT, or null when the request is anonymous), decide
// whether the write may proceed.
//
// Rules:
//   • A deleted account's handle answers 404, whether its row was kept or removed.
//     A retired alias answers 409
//     when no row exists or an unowned row collides with another profile's alias.
//     Both refusals apply to every caller, including the alias owner.
//     `requireAccountOwner` refuses non-owners with 403 before these checks.
//   • An existing live, unlinked, non-reserved legacy profile is frozen against account ownership.
//     It keeps the anonymous demo path, but an authenticated write cannot claim
//     it. A genuinely new handle can still be created and linked. That demo path
//     grants no VERIFIED ACTOR, so a write whose record has to be attributable
//     asks gateHasVerifiedActor and refuses rather than storing an unattributable
//     row.
//   • Linked handle (rowUserId set): allowed ONLY when the caller is
//     authenticated AND their uid matches. A non-owner — anonymous OR a different
//     signed-in user — is rejected. This is the security win: once a handle is
//     claimed by an account, it can't be hijacked by a self-asserted handle.
//   • Concurrent creation of the same new handle returns 409.

import { withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { callerUserId, verifyCallerAuth } from "@/lib/authServer";
import { identityHandleStore } from "@/lib/identityHandleStore";
import { assessPubmaxxHandle } from "@/lib/pubmaxxIdentity";
import { normalizeHandle } from "@/lib/profiles";
import { HandleUnavailableError } from "@/lib/handleUnavailableError";
import { isProfileTombstoned, profileStore } from "@/lib/profileStore";

export type OwnershipDecision =
  | { allowed: true; reason: "unlinked" | "owner" }
  | { allowed: false; reason: "not-owner"; status: 403 };

export type HandleActionGate =
  | { allowed: true; callerUserId: string | null; handle: string }
  | { allowed: false; status: number; error: string };

type HandleActionIntent = "read" | "write" | "delete";

const NOT_OWNER_ERROR =
  "This handle belongs to a signed-in account. Sign in as its owner to continue.";

const HANDLE_NOT_AVAILABLE_ERROR = "That handle isn't available.";

export type HandleActionOptions = {
  /**
   * Messages and notifications reads. An unowned row and a tombstone (the
   * owner column cleared on account deletion) are the same refusal as a
   * handle owned by somebody else. The rules above govern demo access when this
   * option is absent.
   */
  requireAccountOwner?: boolean;
};

/** One owner for deciding whether a route action may claim an unlinked handle. */
function handleActionIntent(method: string): HandleActionIntent {
  const normalized = method.toUpperCase();
  if (normalized === "GET" || normalized === "HEAD") return "read";
  if (normalized === "DELETE") return "delete";
  return "write";
}

/**
 * Decide whether a caller may write to `handle`'s profile.
 *
 * @param rowUserId    profiles.user_id for the target handle, or null when the
 *                     handle has no row yet OR the row is unlinked (demo).
 * @param callerUserId the caller's VERIFIED auth uid, or null when the request
 *                     carries no valid session (anonymous).
 */
export function decideProfileWrite(
  rowUserId: string | null | undefined,
  callerUserId: string | null | undefined,
): OwnershipDecision {
  const linkedTo = typeof rowUserId === "string" && rowUserId ? rowUserId : null;
  const caller = typeof callerUserId === "string" && callerUserId ? callerUserId : null;

  // Unlinked / no row yet → anyone may write (demo path unchanged).
  if (!linkedTo) return { allowed: true, reason: "unlinked" };

  // Linked → only the matching, authenticated owner.
  if (caller && caller === linkedTo) return { allowed: true, reason: "owner" };

  return { allowed: false, reason: "not-owner", status: 403 };
}

/**
 * Whether an allowed gate stands behind a VERIFIED ACTOR.
 *
 * The unlinked demo path allows a write with no signed-in caller, so an allowed
 * gate is not by itself an attributable one. A record that has to name who made
 * it - a priced Pint Drop, which can only corroborate through its authority key
 * - asks this instead of re-deriving the answer from the gate's fields. It
 * applies the same trim as the actor keys built from that id, so the gate and
 * the key can never disagree about whether an actor is there.
 */
export function gateHasVerifiedActor(gate: HandleActionGate): boolean {
  return gate.allowed && Boolean(gate.callerUserId?.trim());
}

/**
 * Shared ownership gate for handle-keyed private/destructive API routes.
 *
 * Resolves the caller's verified JWT identity, looks up whether `handle` is
 * already linked to a `profiles.user_id`, and applies {@link decideProfileWrite}.
 * Existing unlinked profiles remain frozen against account ownership. Their
 * anonymous demo path remains, but an authenticated write may only create and
 * link a genuinely new handle. Reads and deletes never claim ownership.
 *
 * Unlinked, non-reserved handles keep the demo path. Linked handles require the
 * matching signed-in owner. A deleted account's tombstone answers 404 and a
 * retired alias 409, because both are held. Fail-closed on store errors so an
 * outage cannot open a linked handle to anonymous writes.
 *
 * A route that already verified the bearer passes `verifiedUserId` so the JWT
 * is checked once per request rather than once per gate. Omitting it keeps the
 * old behaviour; passing `null` states the caller is anonymous.
 *
 * `requireAccountOwner` closes the private-inbox read. A messages or
 * notifications read is allowed only when this caller's account owns a live
 * handle. An unowned row and a tombstone answer the same not-owner refusal a
 * handle owned by somebody else already answers.
 */
export async function gateHandleAction(
  request: Request,
  handle: string,
  verifiedUserId?: string | null,
  options?: HandleActionOptions,
): Promise<HandleActionGate> {
  const key = normalizeHandle(handle);
  if (!key) {
    return {
      allowed: false,
      status: 400,
      error: "Add a handle.",
    };
  }

  const caller =
    verifiedUserId === undefined ? await callerUserId(request) : verifiedUserId;

  try {
    const store = profileStore();
    // Generic profile creation never grants account ownership. An authenticated
    // mutation may create an absent handle already owned, but cannot inherit an
    // existing unowned row.
    const existing = await store.getByHandle(key);
    const rowUserId = existing?.userId ?? null;
    const callerOwnsHandle = Boolean(
      caller && rowUserId && caller === rowUserId,
    );
    // A deleted account keeps its rows and clears the owner. That row, and a
    // handle no account has ever owned, are not a demo inbox.
    if (options?.requireAccountOwner && !callerOwnsHandle) {
      return {
        allowed: false,
        status: 403,
        error: NOT_OWNER_ERROR,
      };
    }
    // An older deleted account kept its row with the owner cleared. That row is
    // nobody's to write or read through a handle gate: not the demo lane's and
    // not a new account's (audit finding
    // lib/profileOwnership:gateHandleAction-unlinked-lane-ignores-tombstone-and-retired-alias).
    // Full deletion removes the row, which the retired handle read below covers.
    if (isProfileTombstoned(existing)) {
      return {
        allowed: false,
        status: 404,
        error: "Profile not found.",
      };
    }
    // Reserved contributor handles stay blocked for new claims and hijacks, but
    // a signed-in owner saving their own current handle must succeed idempotently.
    // A linked handle taken by someone else is a 403, not a reserved 409.
    if (!callerOwnsHandle && !rowUserId) {
      const assessment = assessPubmaxxHandle(key);
      if (!assessment.ok && assessment.reason === "reserved") {
        return {
          allowed: false,
          status: 409,
          error: assessment.error,
        };
      }
    }
    const aliasProfileId = !rowUserId
      ? await identityHandleStore().aliasProfileId(key)
      : null;
    if (aliasProfileId && aliasProfileId !== existing?.id) {
      return {
        allowed: false,
        status: 409,
        error: HANDLE_NOT_AVAILABLE_ERROR,
      };
    }
    if (!existing && (await identityHandleStore().heldByDeletedAccount(key))) {
      return {
        allowed: false,
        status: 404,
        error: "Profile not found.",
      };
    }
    const linkNewHandle = handleActionIntent(request.method) === "write";
    if (
      existing &&
      !rowUserId &&
      caller &&
      linkNewHandle
    ) {
      return {
        allowed: false,
        status: 409,
        error: "That legacy handle is frozen. Choose a new handle for this account.",
      };
    }
    const decision = decideProfileWrite(rowUserId, caller);
    if (!decision.allowed) {
      return {
        allowed: false,
        status: decision.status,
        error: NOT_OWNER_ERROR,
      };
    }

    if (linkNewHandle && !existing && caller) {
      try {
        await store.createOwned(key, caller);
      } catch (err) {
        // Concurrent creation of the same new handle surfaces as 409 so the
        // client can re-auth / pick another handle instead of a generic 503.
        const message = err instanceof Error ? err.message : String(err);
        if (/already has a handle/i.test(message)) {
          return {
            allowed: false,
            status: 409,
            error: "This account already has a handle. Use that handle, or rename it first.",
          };
        }
        if (err instanceof HandleUnavailableError) {
          return {
            allowed: false,
            status: 409,
            error: HANDLE_NOT_AVAILABLE_ERROR,
          };
        }
        throw err;
      }
    }

    return { allowed: true, callerUserId: caller, handle: key };
  } catch {
    return {
      allowed: false,
      status: 503,
      error: "Something went wrong. Try again.",
    };
  }
}

/**
 * The caller's verified user id, or null for an absent, invalid or banned
 * bearer. Throws when the bearer could not be checked, so a read that depends
 * on who is asking answers "unavailable" rather than treat the caller as a
 * stranger.
 */
export async function checkedCallerUserId(request: Request): Promise<string | null> {
  const verification = await verifyCallerAuth(request);
  if (verification.status === "unavailable") throw new Error("Auth verification is unavailable.");
  return verification.status === "verified" ? verification.identity.id : null;
}

/**
 * `handle` when moderation withdrew it from public view and the request's
 * verified bearer owns it, otherwise undefined. A live handle never pays the
 * bearer check. Throws when the withdrawal read, the bearer check or the owner
 * read fails: an owner it could not check is not a stranger.
 */
export async function callerOwnedWithdrawnHandle(
  request: Request,
  handle: string,
): Promise<string | undefined> {
  const key = normalizeHandle(handle);
  if (!key) return undefined;
  if (!(await withdrawnHandles([key])).has(key)) return undefined;
  const caller = await checkedCallerUserId(request);
  if (!caller) return undefined;
  const row = await profileStore().getByHandle(key);
  return row?.userId && row.userId === caller ? key : undefined;
}

/**
 * True when moderation withdrew `handle` from public view and the request's
 * verified bearer does not own it: the caller must get the answer an unknown
 * handle gets. A live handle never pays the bearer check. Throws when
 * {@link callerOwnedWithdrawnHandle} cannot answer, so each caller keeps its
 * own fail-soft answer.
 */
export async function handleWithdrawnFromCaller(
  request: Request,
  handle: string,
): Promise<boolean> {
  const key = normalizeHandle(handle);
  if (!key || !(await withdrawnHandles([key])).has(key)) return false;
  return !(await callerOwnedWithdrawnHandle(request, key));
}
