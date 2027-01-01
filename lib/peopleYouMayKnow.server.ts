import "server-only";

// The read behind GET /api/profiles/may-know: the signed-in viewer's mates of
// mates (lib/peopleYouMayKnow.ts holds the rule). WHO IS ASKING comes from the
// bearer and never from a parameter, so a list is only ever its owner's.
//
// A person is left out when their account is private, withdrawn, a test
// handle, or on either side of a Social block. A block check that cannot
// answer leaves the person out too: a missed suggestion costs nothing, and a
// blocked person on the list is the thing this read must never show.

import { accountIsPrivate } from "@/lib/accountVisibility";
import { isKnownTestHandle, withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { callerUserId } from "@/lib/authServer";
import { profileMayWearAvatar } from "@/lib/avatarResolve";
import type { FollowRelation } from "@/lib/followRelation";
import { followStore, type FollowStore } from "@/lib/followStore";
import { MAY_KNOW_MATES_READ, MAY_KNOW_MAX, rankMayKnow } from "@/lib/peopleYouMayKnow";
import { normalizeHandle } from "@/lib/profiles";
import {
  isProfileTombstoned,
  profileStore,
  publicOwnedImageUrl,
  type ProfileRecord,
} from "@/lib/profileStore";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";
import { readSocialBlocksBetween, socialRelationshipBetweenProfiles } from "@/lib/socialRelationships.server";
import { selectStore } from "@/lib/storeBackend";
import { isSupabaseConfigured } from "@/lib/supabase";

type MayKnowPerson = {
  handle: string;
  displayName?: string;
  avatarUrl?: string;
  /** The viewer's mates who are mates with this person. */
  via: string[];
  /** "follows_you" when they already added the viewer. */
  relation: Extract<FollowRelation, "none" | "follows_you">;
};

export type MayKnowResult =
  | { ok: true; people: MayKnowPerson[] }
  | { ok: false; status: 401 | 503; code: string; error: string };

export type MayKnowDeps = {
  viewerProfile(request: Request): Promise<ProfileRecord | null>;
  follows: Pick<FollowStore, "listFollowing" | "listFollowers" | "mutualsAmong">;
  withdrawn(handles: readonly string[]): Promise<ReadonlySet<string>>;
  profiles(handles: readonly string[]): Promise<ReadonlyMap<string, ProfileRecord>>;
  blocksBetween: typeof readSocialBlocksBetween;
};

const SIGN_IN: MayKnowResult = {
  ok: false,
  status: 401,
  code: "SIGN_IN_REQUIRED",
  error: "Sign in and claim a handle first.",
};
const UNAVAILABLE: MayKnowResult = {
  ok: false,
  status: 503,
  code: "STORE_UNAVAILABLE",
  error: "This isn't working right now. Try again.",
};

function defaultMayKnowDeps(): MayKnowDeps {
  return {
    async viewerProfile(request) {
      const userId = await callerUserId(request);
      if (!userId) return null;
      return profileStore().getByUserId(userId);
    },
    follows: followStore(),
    withdrawn: withdrawnHandles,
    profiles: (handles) => profileStore().getDiscoveryProfilesByHandles(handles),
    blocksBetween: selectStore<MayKnowDeps["blocksBetween"]>(
      async () => socialMemoryBlocked,
      readSocialBlocksBetween,
    ),
  };
}

export async function discoveryBlocked(viewer: ProfileRecord, other: ProfileRecord): Promise<boolean> {
  if (socialMemoryBlocked(viewer.id, other.id)) return true;
  if (!isSupabaseConfigured()) return false;
  const relationship = await socialRelationshipBetweenProfiles(viewer.id, other.id);
  return relationship === "blocked" || relationship === "unavailable";
}

function card(profile: ProfileRecord): Pick<MayKnowPerson, "displayName" | "avatarUrl"> {
  const avatarUrl = profileMayWearAvatar(profile) ? publicOwnedImageUrl(profile, "avatar") : null;
  return {
    ...(profile.displayName ? { displayName: profile.displayName } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
  };
}

export function shownToStrangers(profile: ProfileRecord | null): profile is ProfileRecord {
  return Boolean(profile) && !isProfileTombstoned(profile) && !accountIsPrivate(profile?.visibility) && !isKnownTestHandle(profile?.handle ?? "");
}

// If the withdrawal RPC fails, the fallback checks each owner's auth status.
// Read another group only when withdrawn mates leave places to fill.
async function firstMateHandles(
  mutuals: readonly string[],
  withdrawn: MayKnowDeps["withdrawn"],
): Promise<string[]> {
  const sorted = [...new Set(mutuals.filter(Boolean))].sort();
  const mates: string[] = [];
  for (let at = 0; at < sorted.length && mates.length < MAY_KNOW_MATES_READ; at += MAY_KNOW_MATES_READ) {
    const batch = sorted.slice(at, at + MAY_KNOW_MATES_READ);
    const hidden = await withdrawn(batch);
    mates.push(...batch.filter((handle) => !hidden.has(handle)));
  }
  return mates.slice(0, MAY_KNOW_MATES_READ);
}

export async function readPeopleYouMayKnow(
  request: Request,
  dependencies?: MayKnowDeps,
): Promise<MayKnowResult> {
  try {
    const deps = dependencies ?? defaultMayKnowDeps();
    const viewerProfile = await deps.viewerProfile(request);
    if (!viewerProfile) return SIGN_IN;
    const viewer = normalizeHandle(viewerProfile.handle);
    if (!viewer) return SIGN_IN;

    const [following, followers] = await Promise.all([
      deps.follows.listFollowing(viewer),
      deps.follows.listFollowers(viewer),
    ]);
    const followerSet = new Set(followers.map((handle) => normalizeHandle(handle)));
    const mutuals = following.map((handle) => normalizeHandle(handle)).filter((handle) => followerSet.has(handle));
    const mateHandles = await firstMateHandles(mutuals, deps.withdrawn);
    const mateProfiles = await deps.profiles(mateHandles);
    const liveMates = mateHandles.flatMap((handle) => {
      const profile = mateProfiles.get(handle);
      return profile && !isProfileTombstoned(profile) ? [profile] : [];
    });
    const blockedMate = await deps.blocksBetween(
      [viewerProfile.id],
      liveMates.map((mate) => mate.id),
      request.signal,
    );
    const allowedMates = liveMates.filter((mate) => !blockedMate(viewerProfile.id, mate.id));
    const mates = allowedMates.map((mate) => mate.handle);
    if (mates.length === 0) return { ok: true, people: [] };

    const ranked = rankMayKnow({
      viewer,
      mates,
      matesOfMates: await deps.follows.mutualsAmong(mates),
      viewerFollowing: following,
    }).filter((candidate) => !isKnownTestHandle(candidate.handle));
    // Read a few more than are shown, so a private or blocked account still
    // leaves a full list.
    const shortlist = ranked.slice(0, MAY_KNOW_MAX * 2);
    if (shortlist.length === 0) return { ok: true, people: [] };

    const hidden = await deps.withdrawn(shortlist.map((candidate) => candidate.handle));
    const eligible = shortlist.filter(({ handle }) => !hidden.has(handle));
    const profiles = await deps.profiles(eligible.map(({ handle }) => handle));
    const candidates = eligible.flatMap(({ handle, via }) => {
      const profile = profiles.get(handle) ?? null;
      return shownToStrangers(profile) ? [{ profile, via }] : [];
    });
    const blocked = await deps.blocksBetween(
      [viewerProfile.id, ...allowedMates.map((mate) => mate.id)],
      candidates.map(({ profile }) => profile.id),
      request.signal,
    );
    const cards = new Map<string, ReturnType<typeof card>>();
    const verifiedLinks = new Map<string, string[]>();
    for (const { profile, via } of candidates) {
      if (blocked(viewerProfile.id, profile.id)) continue;
      cards.set(profile.handle, card(profile));
      for (const mate of via) {
        const mateProfile = mateProfiles.get(mate);
        if (!mateProfile || blocked(mateProfile.id, profile.id)) continue;
        const links = verifiedLinks.get(mate) ?? [];
        links.push(profile.handle);
        verifiedLinks.set(mate, links);
      }
    }
    const people: MayKnowPerson[] = rankMayKnow({
      viewer,
      mates,
      matesOfMates: verifiedLinks,
      viewerFollowing: following,
    }).slice(0, MAY_KNOW_MAX).map((candidate) => ({
      ...candidate,
      ...cards.get(candidate.handle),
      relation: followerSet.has(candidate.handle) ? "follows_you" : "none",
    }));
    return { ok: true, people };
  } catch {
    return UNAVAILABLE;
  }
}
