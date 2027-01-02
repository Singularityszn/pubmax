// Public profile read seam for /u/[handle]. Returns the stored profile
// projection (or null), follower/following counts, and whether
// a `?viewer=<handle>` already follows this handle (drives the follow button's
// initial state without a second request).
//
// WHAT THE READ CARRIES IS A PROJECTION, NOT A ROW. A private account (its own
// visible choice, migration 0154) answers its full card to its owner and to a
// mate, and the limited card to everybody else. The body therefore carries TWO
// facts and they are different: `profile.visibility` is the CHOICE the account
// made, and `projection` is which of the two answers THIS reader was handed.
// `lib/profileVisibilityBoundary.server.ts` is the only place that is decided.

import { profilePublicPresence, withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { isAccountVisibility } from "@/lib/accountVisibility";
import { isLimited } from "@/lib/pintDrops";
import { normalizeHandle } from "@/lib/profiles";
import { assessPubmaxxDisplayName } from "@/lib/pubmaxxIdentity";
import { gateHandleAction } from "@/lib/profileOwnership";
import { callerUserId, verifyCallerAuth } from "@/lib/authServer";
import { messageableHandles } from "@/lib/messageSafety.server";
import { projectionCarriesSocialLinks } from "@/lib/profileVisibility";
import { resolveProfileProjection } from "@/lib/profileVisibilityBoundary.server";
import {
  PROFILE_IMAGE_SLOTS,
  profileImageStagingKey,
} from "@/lib/profileImageSlots";
import {
  isProfileTombstoned,
  MAX_FAVOURITE_DRINK,
  MAX_INTERESTS,
  MAX_WORKPLACE,
  profileImageState,
  profileStore,
  ProfileVisibilityUnavailableError,
  publicProfileFromRecord,
  type ProfilePatch,
  type ProfileRecord,
} from "@/lib/profileStore";
import { publicCoverUrls } from "@/lib/profileCoverPhotoStore";
import { followStore } from "@/lib/followStore";
import { markContributorsDepartedByProfileId } from "@/lib/nightMemoryStore";
import { privateIdentityStore } from "@/lib/privateIdentityStore";
import { referralStore } from "@/lib/referralStore";
import { socialConnectionStore } from "@/lib/socialConnectionStore";
import { publicSocialLinks, type PublicSocialLink } from "@/lib/socialConnections";
import {
  clientIp,
  hashIp,
  isSupabaseConfigured,
  requiresSupabaseStore,
} from "@/lib/supabase";
import { cleanText } from "@/lib/textClean";
import { assertServerEnv } from "@/lib/serverEnv";
import { authUnavailableError, publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { isSocialFriendsLaunchEnabled, SOCIAL_FRIENDS_LAUNCH_ENV } from "@/lib/socialLaunch";
import { hasVerifiedContributorBadge } from "@/lib/verifiedContributor.server";

assertServerEnv();

function stores() {
  return { profiles: profileStore(), follows: followStore() };
}

// The owner's own linked socials. Public on purpose: a person typed each one in
// on their own account and can remove it in one tap. This is the ONLY public
// addition to the payload: email, date of birth, gender and full name stay
// behind the owner-authenticated onboarding read
// (__tests__/profilesRoutePrivacy.test.ts pins that). Fail-soft, because a
// connections hiccup may not take a whole profile page down with it.
async function publicLinksFor(profile: ProfileRecord | null): Promise<PublicSocialLink[]> {
  if (!profile?.userId || isProfileTombstoned(profile)) return [];
  try {
    return publicSocialLinks(await socialConnectionStore().list(profile.userId));
  } catch {
    return [];
  }
}

// Two people who stopped following each other can still open their old chat.
// Who somebody has chatted with is private, so the answer is for the verified
// caller and never for `?viewer=`.
async function callerCanMessage(request: Request, handle: string): Promise<boolean | undefined> {
  const userId = await callerUserId(request);
  const caller = userId ? await profileStore().getHandleByUserId(userId) : null;
  if (!caller || caller === handle) return undefined;
  return (await messageableHandles(caller, [handle])).has(handle);
}

// Trust boundary for profile edits — the request body is untrusted. cleanText
// (lib/textClean) strips inline HTML angle brackets + control chars, collapses
// whitespace, and caps length; cleanHttpUrl validates the avatar link. Both mirror
// the shared trust boundary so every write path agrees.

// Editable field caps. The handle itself is NOT editable here (it is the
// identity key — renaming is a separate, auth-gated operation).
const MAX_DISPLAY_NAME = 60;
const MAX_BIO = 280;
const MAX_HOME_CITY = 60;

// Build a ProfilePatch from an untrusted body.
// sent are included, so an edit form that omits a field never clears it. Empty
// strings are meaningful: they clear an optional field (stored as null).
function buildPatch(
  body: Record<string, unknown>,
): { ok: true; patch: ProfilePatch } | { ok: false; error: string } {
  const patch: ProfilePatch = {};

  if ("displayName" in body) {
    const name = cleanText(body.displayName, MAX_DISPLAY_NAME);
    if (name) {
      const assessment = assessPubmaxxDisplayName(name);
      if (!assessment.ok) return { ok: false, error: assessment.error };
    }
    patch.displayName = name || null;
  }
  if ("bio" in body) {
    const bio = cleanText(body.bio, MAX_BIO);
    patch.bio = bio || null;
  }
  if ("homeCity" in body) {
    const city = cleanText(body.homeCity, MAX_HOME_CITY);
    patch.homeCity = city || null;
  }
  if ("favouriteDrink" in body) {
    const drink = cleanText(body.favouriteDrink, MAX_FAVOURITE_DRINK);
    patch.favouriteDrink = drink || null;
  }
  if ("interests" in body) {
    const interests = cleanText(body.interests, MAX_INTERESTS);
    patch.interests = interests || null;
  }
  if ("workplace" in body) {
    const workplace = cleanText(body.workplace, MAX_WORKPLACE);
    patch.workplace = workplace || null;
  }
  // The one field with a closed vocabulary rather than a cap. A word neither of
  // us knows is REFUSED here rather than cleaned into one of the two, because
  // guessing would either publish or hide somebody on a value they did not send.
  if ("visibility" in body) {
    if (!isAccountVisibility(body.visibility)) {
      return { ok: false, error: "Choose public or private." };
    }
    patch.visibility = body.visibility;
  }
  if ("avatarUrl" in body) {
    return {
      ok: false,
      error: "Use the photo upload on your profile to change your avatar.",
    };
  }

  return { ok: true, patch };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ handle: string }> },
): Promise<Response> {
  const handle = normalizeHandle((await params).handle);
  if (!handle) {
    return publicApiError("Missing handle.", "INVALID_REQUEST", 400);
  }

  const { profiles, follows } = stores();
  const socialEnabled = isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV]);
  const viewer = normalizeHandle(new URL(request.url).searchParams.get("viewer") ?? "");

  try {
    // Only compute follow status for a *different* viewer. BOTH edges travel,
    // because one of them cannot tell "Mates" from "Follows you"
    // (lib/followRelation.ts owns that resolution). A withdrawn viewer answers
    // like a viewer who never existed: both flags stay false, so the query
    // cannot say that handle exists. These reads do not depend on the profile
    // row, so they run beside it.
    const viewerEdges: Promise<[boolean, boolean]> = socialEnabled && viewer && viewer !== handle
      ? withdrawnHandles([viewer]).then(async (withdrawn) => {
          if (withdrawn.has(viewer)) return [false, false];
          const edges = await follows.edgesWith(viewer, [handle]);
          return [edges.following.has(handle), edges.followers.has(handle)];
        })
      : Promise.resolve([false, false]);
    const canMessageRead = socialEnabled && viewer && viewer !== handle
      ? callerCanMessage(request, handle).catch(() => undefined)
      : undefined;
    const [profile, counts, [viewerFollowing, followsViewer]] = await Promise.all([
      profiles.getByHandle(handle),
      socialEnabled ? follows.counts(handle) : Promise.resolve(null),
      viewerEdges,
    ]);

    // The reads below depend only on the row, so they start together. Each
    // answer is used only after the presence gate below lets it through, and a
    // read the gate discards cannot fail the response.
    const projectionRead = resolveProfileProjection({
      request,
      profile,
      readCoverUrls: async () =>
        profile ? await publicCoverUrls(profile.id) : undefined,
    }).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    const badgeRead = hasVerifiedContributorBadge(profile);
    const linksRead = socialEnabled ? publicLinksFor(profile) : Promise.resolve([]);

    // Auth-deletion stamp only. Legacy user_id-null rows stay fully live.
    // A banned or suspended handle answers the same body as a handle nobody
    // owns, except to its verified owner. A distinct 404 is how a reader
    // learns the account existed.
    const presence = await profilePublicPresence(profile);
    const verification = !profile || presence === "withdrawn"
      ? await verifyCallerAuth(request)
      : null;
    if (verification?.status === "unavailable") return authUnavailableError();
    if (verification?.status === "invalid" || verification?.status === "banned") {
      return publicApiError("Sign in again to read this profile.", "UNAUTHENTICATED", 401);
    }
    if (presence === "withdrawn" && !(
      verification?.status === "verified" && verification.identity.id === profile?.userId
    )) {
      return jsonNoStore(
        {
          profile: null,
          projection: "full",
          socialLinks: [],
          counts: socialEnabled ? { followers: 0, following: 0 } : null,
          viewerFollowing: false,
          followsViewer: false,
        },
        { status: 200 },
      );
    }

    if (presence === "gone" || isProfileTombstoned(profile)) {
      return jsonNoStore(
        {
          profile: null,
          projection: "full",
          status: "gone",
          socialLinks: [],
          counts,
          viewerFollowing: false,
          followsViewer: false,
        },
        { status: 200 },
      );
    }

    // WHAT THIS READER MAY HAVE IS ONE SEAM'S ANSWER. `resolveProfileProjection`
    // fails closed to the limited card and derives its viewer from the BEARER,
    // never from `?viewer=` above: that parameter is the follow control's own
    // convenience and is self-asserted, so it may decide what a button says and
    // never what a body carries.
    //
    // The card's backdrop is a ROTATION of up to five photos, so the full read
    // carries the ordered list beside the single back-compat cover. A list that
    // could not be read travels as absent rather than as empty, and the header
    // falls back to cover #1. It is handed over as a THUNK the seam spends only
    // on the full lane, because a limited card carries no backdrop and a private
    // profile a stranger opened must not pay for photographs nobody hands them.
    const [projectionResult, verifiedContributor] = await Promise.all([
      projectionRead,
      presence === "visible" && badgeRead,
    ]);
    if (!projectionResult.ok) throw projectionResult.error;
    const projection = projectionResult.value;
    // The linked socials are public BY CHOICE on a public account, so they are
    // exactly as private as the bio beside them.
    const carriesLinks =
      socialEnabled && projectionCarriesSocialLinks(projection.projection);
    const canMessage = await canMessageRead;
    return jsonNoStore(
      {
        profile: projection.profile && verifiedContributor
          ? { ...projection.profile, verifiedContributor: true }
          : projection.profile,
        projection: projection.projection,
        socialLinks: carriesLinks ? await linksRead : [],
        counts,
        viewerFollowing,
        followsViewer,
        ...(canMessage === undefined ? {} : { canMessage }),
      },
      { status: 200 },
    );
  } catch {
    return publicApiError("Something went wrong. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

// Update the editable fields of a profile ("claim your handle" / edit-profile).
//
// OWNERSHIP (user story 31), enforced HERE at the API seam because writes route
// through the service-role admin client (which bypasses RLS — so RLS alone can't
// gate the app's own writes; see lib/profileOwnership.ts + migration 0009):
//   • We resolve the caller's VERIFIED auth uid from their bearer token
//     (callerUserId → Supabase auth.getUser). No token / invalid token → null
//     (anonymous), never a trusted uid.
//   • An existing unlinked legacy handle keeps anonymous demo edits. An
//     anonymous PATCH of a handle with no row stores nothing, so it cannot
//     freeze that handle against the account that later claims it. An
//     authenticated write cannot turn a legacy row into account ownership. A
//     genuinely new handle can still be created and linked by its account. A
//     LINKED handle is editable only by its owner, so a non-owner (anonymous
//     OR a different account) gets 403. This is the security win: once
//     claimed, a handle can't be hijacked.
//
// Regardless of auth we still apply the full server-side trust boundary below
// (strip HTML/control chars, cap lengths, validate the avatar URL) and
// rate-limit, so any caller can neither inject markup nor flood the write path.
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ handle: string }> },
): Promise<Response> {
  const handle = normalizeHandle((await params).handle);
  if (!handle) {
    return publicApiError("Missing handle.", "INVALID_REQUEST", 400);
  }

  // Rate-limit per handle + hashed IP so a profile can't be edit-spammed.
  const key = `profile-edit:${handle}:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }
  let body: Record<string, unknown>;
  try {
    body = (await boundedJson(request)) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  if (!body || typeof body !== "object") {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const built = buildPatch(body);
  if (!built.ok) {
    return publicApiError(built.error, "INVALID_REQUEST", 400);
  }

  // In production we require the durable store — silently editing an in-memory
  // row that vanishes on the next cold start would be a lie about persistence.
  if (requiresSupabaseStore() && !isSupabaseConfigured()) {
    return publicApiError("Something went wrong. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }

  // OWNERSHIP GATE: linked handle → JWT owner only; unlinked → demo path.
  const gate = await gateHandleAction(request, handle);
  if (!gate.allowed) {
    return publicApiErrorFromStatus(gate.error, gate.status);
  }

  try {
    const store = profileStore();
    // An authenticated new-handle write was already created, owned, by the
    // gate. An anonymous PATCH must not insert a row: that insert is unowned,
    // and an unowned row is frozen against the account that later claims it.
    const profile = await store.update(handle, built.patch);
    if (!profile) {
      return publicApiError("Profile not found.", "NOT_FOUND", 404);
    }
    return jsonNoStore({ profile: publicProfileFromRecord(profile) }, { status: 200 });
  } catch (err) {
    // The one storage failure worth its own sentence: the person asked to change
    // who can see their profile and the column that answer lives in is not
    // deployed yet, so nothing was saved and the generic line would read as if
    // the rest of the edit had been.
    if (err instanceof ProfileVisibilityUnavailableError) {
      return publicApiError(err.message, "STORE_UNAVAILABLE", 503, { retryable: true });
    }
    return publicApiError("Something went wrong. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

// Soft-delete a profile (clear editable fields). Same ownership gate as PATCH:
// unlinked handles stay deletable by anyone (demo); linked handles require the
// matching authenticated owner. We deliberately do NOT hard-delete the row —
// follows and handle-keyed activity would cascade — see
// ProfileStore.softDeleteForCaller.
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ handle: string }> },
): Promise<Response> {
  const handle = normalizeHandle((await params).handle);
  if (!handle) {
    return publicApiError("Missing handle.", "INVALID_REQUEST", 400);
  }

  const key = `profile-delete:${handle}:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  if (requiresSupabaseStore() && !isSupabaseConfigured()) {
    return publicApiError("Something went wrong. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }

  const gate = await gateHandleAction(request, handle);
  if (!gate.allowed) {
    return publicApiErrorFromStatus(gate.error, gate.status);
  }

  try {
    const store = profileStore();
    // Capture owned-avatar keys before soft-delete nulls them so Storage cleanup
    // can still find the face bytes.
    const prior = await store.getByHandle(handle);
    const deletion = await store.softDeleteForCaller(handle, gate.callerUserId);
    if (deletion.status === "not-found") {
      return publicApiError("Profile not found.", "NOT_FOUND", 404);
    }
    if (deletion.status === "forbidden") {
      return publicApiError("This handle belongs to a signed-in account. Sign in as its owner to continue.", "FORBIDDEN", 403);
    }

    const { ownerUserId, profile } = deletion;

    if (prior?.id) {
      for (const slot of PROFILE_IMAGE_SLOTS) {
        const state = profileImageState(prior, slot);
        if (slot === "avatar" && !state.objectKey && !state.generation) continue;
        try {
          const { purgeProfileImageObjects, supabaseProfileImageStorage } = await import(
            "@/lib/profileImageMedia.server"
          );
          const known = [
            state.objectKey,
            state.generation
              ? profileImageStagingKey(slot, prior.id, state.generation)
              : null,
          ].filter((key): key is string => typeof key === "string" && key.length > 0);
          await purgeProfileImageObjects(slot, prior.id, supabaseProfileImageStorage, known);
        } catch (err) {
          console.error(
            `[${slot}] profile soft-delete: FAILED to purge ${slot} objects`,
            err,
          );
        }
      }
    }

    if (ownerUserId) {
      await privateIdentityStore().erase(ownerUserId);
      await referralStore().eraseAccount(ownerUserId);
    }

    // Redaction on account deletion (Wayfinder 5.5): mark this account's Story
    // contributions "withdrawn" so the publish gate erases their content +
    // identity from every published Story on the next public read — without
    // destroying the rest of anyone's Story. Additive, and fail-soft: a marking
    // hiccup must not fail the delete the caller already succeeded at, but it is
    // logged loudly so the owner can reconcile.
    if (ownerUserId) {
      try {
        const marked = await markContributorsDepartedByProfileId(ownerUserId);
        if (marked > 0) {
          console.info(
            `[redaction] account deletion: marked ${marked} Story contribution(s) departed`,
          );
        }
      } catch (err) {
        console.error(
          `[redaction] account deletion: FAILED to mark Story contributions departed: reconcile manually`,
          err,
        );
      }
    }

    return jsonNoStore({ profile: publicProfileFromRecord(profile) }, { status: 200 });
  } catch {
    return publicApiError("Something went wrong. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

// Some clients (and form libraries) prefer PUT for a full-resource update. The
// semantics here are identical — a validated, rate-limited field patch — so PUT
// is an alias for PATCH.
export const PUT = PATCH;
