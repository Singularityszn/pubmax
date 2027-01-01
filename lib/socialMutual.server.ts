import "server-only";

// ONE RULE FOR "IS THIS PERSON STILL MY MATE". A mate is a mutual follow that
// neither side blocks. The follow graph's mutual list is the first filter; this
// check is the second, asked per person before their name is shown beside
// something they did (a price they paid, a pub they are in). It reads the same
// pair relationship the Social graph writes use, so a block either way removes
// the mate at once. Mates' prices (lib/matesPrices.server.ts) and "I'm here"
// presence (lib/presenceAudience.server.ts) both ask it.
//
// A summon and the mates' board ask the stricter question, isUnmutedMate: a
// mute either way also removes the mate, and an unavailable answer throws
// instead of reading as "not a mate", so the caller can say it is unavailable.

import { groupsOf } from "@/lib/groupsOf";
import { isProfileTombstoned, profileStore, type ProfileRecord } from "@/lib/profileStore";
import { socialMemoryBlocked, socialMemoryMutes } from "@/lib/socialBlockMemory";
import { socialInteractionStore } from "@/lib/socialInteractionStore";
import { socialRelationshipBetweenProfiles, socialRelationshipsWithProfiles } from "@/lib/socialRelationships.server";
import { admin, selectStore } from "@/lib/storeBackend";
import { isSupabaseConfigured } from "@/lib/supabase";

/** The verified Social account asking. */
export type MutualViewer = { profileId: string; handle: string };

/** The verified Social account asking, with its private Social account id. */
export type MateViewer = MutualViewer & { accountId: string };

/**
 * True only when the pair is still mutual and neither side blocks the other.
 * Fails closed: a missing, tombstoned or unlinked profile, the viewer
 * themselves, or an unavailable relationship answer is not a mate.
 */
export async function isLiveMutual(viewer: MutualViewer, mateHandle: string): Promise<boolean> {
  return (await liveMutualAnswer(viewer, mateHandle)) === true;
}

/** isLiveMutual, but throws when the relationship cannot be read. */
export async function isLiveMutualOrThrow(viewer: MutualViewer, mateHandle: string): Promise<boolean> {
  const answer = await liveMutualAnswer(viewer, mateHandle);
  if (answer === "unavailable") throw new Error("Friend relationship unavailable");
  return answer;
}

async function liveMutualAnswer(viewer: MutualViewer, mateHandle: string): Promise<boolean | "unavailable"> {
  const mate = await profileStore().getByHandle(mateHandle);
  if (!mate || !mate.userId || isProfileTombstoned(mate)) return false;
  if (mate.id === viewer.profileId) return false;
  if (socialMemoryBlocked(viewer.profileId, mate.id)) return false;
  // Keyless dev has no relationship RPC; the memory block set above is its
  // whole block list, and the follow graph already said mutual.
  if (!isSupabaseConfigured()) return true;
  const relationship = await socialRelationshipBetweenProfiles(viewer.profileId, mate.id);
  return relationship === "unavailable" ? relationship : relationship === "mutual";
}

/** True when either side has muted the other. Throws when it cannot tell. */
export async function eitherMutes(viewer: MateViewer, handle: string): Promise<boolean> {
  const mate = await profileStore().getByHandle(handle);
  if (!mate || isProfileTombstoned(mate)) return true;
  const store = socialInteractionStore();
  const [mine, theirs] = await Promise.all([
    store.relationship(
      { accountId: viewer.accountId, profileId: viewer.profileId, handle: viewer.handle },
      mate.id,
    ),
    // The relationship read keys on the profile alone; the mate's account id
    // is not read by it.
    store.relationship({ accountId: "", profileId: mate.id, handle: mate.handle }, viewer.profileId),
  ]);
  return mine.muted || theirs.muted;
}

/**
 * True only when the pair is still mutual, neither side blocks the other and
 * neither side mutes the other. Throws when the relationship cannot be read.
 */
export async function isUnmutedMate(
  viewer: MateViewer,
  handle: string,
  mutes: (viewer: MateViewer, handle: string) => Promise<boolean> = eitherMutes,
): Promise<boolean> {
  const mate = await profileStore().getByHandle(handle);
  if (!mate || !mate.userId || isProfileTombstoned(mate)) return false;
  if (mate.id === viewer.profileId || socialMemoryBlocked(viewer.profileId, mate.id)) return false;
  if (isSupabaseConfigured()) {
    const relationship = await socialRelationshipBetweenProfiles(viewer.profileId, mate.id);
    if (relationship === "unavailable") throw new Error("Friend relationship unavailable");
    if (relationship !== "mutual") return false;
  }
  return !(await mutes(viewer, handle));
}

// THE SAME TWO RULES FOR A LIST. A page that names many mates asks these, so
// its reads do not grow with each mate. Each pair is decided exactly as
// isLiveMutual and isUnmutedMate decide it.

/** Ids per mute read: the list travels in the request line. */
const MUTE_BATCH = 100;

/** The handles isLiveMutual accepts, each with its profile. Fails closed in the same way. */
export async function liveMutualsAmong(
  viewer: MutualViewer,
  handles: readonly string[],
): Promise<ReadonlyMap<string, ProfileRecord>> {
  return (await mutualsAmong(viewer, handles)) ?? new Map();
}

/** The handles isUnmutedMate accepts, each with its profile. Throws when a relationship or mute cannot be read. */
export async function unmutedMatesAmong(
  viewer: MateViewer,
  handles: readonly string[],
): Promise<ReadonlyMap<string, ProfileRecord>> {
  const mutual = await mutualsAmong(viewer, handles);
  if (!mutual) throw new Error("Friend relationship unavailable");
  const muted = await mutedAmong(viewer.profileId, [...mutual.values()].map((mate) => mate.id), true);
  return new Map([...mutual].filter(([, mate]) => !muted.has(mate.id)));
}

/** Null when the relationships cannot be read. */
async function mutualsAmong(
  viewer: MutualViewer,
  handles: readonly string[],
): Promise<Map<string, ProfileRecord> | null> {
  const mates = [...(await profileStore().getByHandles(handles))].filter(([, mate]) =>
    mate.userId && !isProfileTombstoned(mate) && mate.id !== viewer.profileId &&
    !socialMemoryBlocked(viewer.profileId, mate.id));
  if (!isSupabaseConfigured() || mates.length === 0) return new Map(mates);
  const relationships = await socialRelationshipsWithProfiles(viewer.profileId, mates.map(([, mate]) => mate.id));
  if (relationships === "unavailable") return null;
  return new Map(mates.filter(([, mate]) => relationships.get(mate.id) === "mutual"));
}

/** Which of these profiles `profileId` has muted, and with `eitherWay` also which of them muted it. Throws when it cannot tell. */
export async function mutedAmong(
  profileId: string,
  otherIds: readonly string[],
  eitherWay = false,
): Promise<ReadonlySet<string>> {
  return selectStore(
    async () => new Set(otherIds.filter((id) =>
      socialMemoryMutes(profileId, id) || (eitherWay && socialMemoryMutes(id, profileId)))),
    async () => {
      const muted = new Set<string>();
      await Promise.all(groupsOf([...new Set(otherIds)], MUTE_BATCH).flatMap((group) => [
        admin().from("social_mutes").select("muted_profile_id")
          .eq("muter_profile_id", profileId).in("muted_profile_id", group)
          .then(({ data, error }) => {
            if (error) throw new Error(error.message);
            for (const row of data ?? []) muted.add(row.muted_profile_id);
          }),
        ...(eitherWay ? [admin().from("social_mutes").select("muter_profile_id")
          .in("muter_profile_id", group).eq("muted_profile_id", profileId)
          .then(({ data, error }) => {
            if (error) throw new Error(error.message);
            for (const row of data ?? []) muted.add(row.muter_profile_id);
          })] : []),
      ]));
      return muted;
    },
  )();
}
