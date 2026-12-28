import "server-only";

import { groupsOf } from "@/lib/groupsOf";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";
import { requireSupabaseAdmin } from "@/lib/supabase";

type SocialRelationshipState =
  | "self"
  | "mutual"
  | "not_mutual"
  | "blocked";

export type SocialRelationshipResolution =
  | SocialRelationshipState
  | "unavailable";

type StoredSocialRelationshipState = Exclude<
  SocialRelationshipState,
  "self"
>;

export type SocialRelationshipServerDependencies = {
  queryRelationship: (
    firstProfileId: string,
    secondProfileId: string,
  ) => Promise<unknown>;
};

const defaultDependencies: SocialRelationshipServerDependencies = {
  async queryRelationship(firstProfileId, secondProfileId) {
    const { data, error } = await requireSupabaseAdmin().rpc(
      "social_relationship_between_profiles",
      {
        p_first_profile_id: firstProfileId,
        p_second_profile_id: secondProfileId,
      },
    );
    if (error) throw new Error(error.message);
    return data;
  },
};

function isProfileId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    value,
  );
}

type BlockCheck = (first: string, second: string) => boolean;
const denyAll: BlockCheck = () => true;

export async function readSocialBlocksBetween(
  firstIds: readonly string[],
  secondIds: readonly string[],
  signal?: AbortSignal,
): Promise<BlockCheck> {
  return (await readSocialBlockSnapshot(firstIds, secondIds, signal)) ?? denyAll;
}

/** Both directions in one snapshot. A null result means no pair could be verified. */
export async function readSocialBlockSnapshot(
  firstIds: readonly string[],
  secondIds: readonly string[],
  signal?: AbortSignal,
): Promise<BlockCheck | null> {
  const first = new Set(firstIds);
  const second = new Set(secondIds);
  const inScope = (a: string, b: string) =>
    (first.has(a) && second.has(b)) || (first.has(b) && second.has(a));
  if (!first.size || !second.size) return denyAll;
  if (signal?.aborted || !firstIds.every(isProfileId) || !secondIds.every(isProfileId)) return null;
  // Discovery checks at most (viewer + 30 mates) x 12 candidates, or 744 directed rows.
  const direction = (from: Set<string>, to: Set<string>) =>
    `and(blocker_profile_id.in.(${[...from].join(",")}),blocked_profile_id.in.(${[...to].join(",")}))`;
  try {
    const read = () => {
      const query = requireSupabaseAdmin()
        .from("social_blocks")
        .select("blocker_profile_id, blocked_profile_id", { count: "exact" })
        .or(`${direction(first, second)},${direction(second, first)}`)
        .retry(false);
      return signal ? query.abortSignal(signal) : query;
    };
    // Supabase wraps rejected fetches as status 0 and marks cancellations with a hint.
    let answer = await read();
    if (
      answer.status === 0 &&
      answer.error?.message.startsWith("TypeError:") &&
      !answer.error.hint &&
      !signal?.aborted
    ) {
      answer = await read();
    }
    const { data, count, error, status } = answer;
    if (signal?.aborted || status !== 200 || error || !Array.isArray(data) || count !== data.length) {
      return null;
    }
    const blocks = new Set<string>();
    for (const { blocker_profile_id: a, blocked_profile_id: b } of data) {
      if (!inScope(a, b)) return null;
      blocks.add(`${a}:${b}`);
      blocks.add(`${b}:${a}`);
    }
    return (a, b) => !inScope(a, b) || socialMemoryBlocked(a, b) || blocks.has(`${a}:${b}`);
  } catch {
    return null;
  }
}

function isStoredSocialRelationshipState(
  value: unknown,
): value is StoredSocialRelationshipState {
  return (
    value === "mutual" ||
    value === "not_mutual" ||
    value === "blocked"
  );
}

export async function socialRelationshipBetweenProfiles(
  firstProfileId: string,
  secondProfileId: string,
  dependencies: SocialRelationshipServerDependencies = defaultDependencies,
): Promise<SocialRelationshipResolution> {
  if (!isProfileId(firstProfileId) || !isProfileId(secondProfileId)) {
    return "unavailable";
  }
  if (firstProfileId === secondProfileId) return "self";
  try {
    const relationship = await dependencies.queryRelationship(
      firstProfileId,
      secondProfileId,
    );
    return isStoredSocialRelationshipState(relationship)
      ? relationship
      : "unavailable";
  } catch {
    return "unavailable";
  }
}

/** Ids per read. One read names the list twice in its request line. */
const RELATIONSHIP_BATCH = 50;

/**
 * `social_relationship_between_profiles` for one profile against many, in
 * three reads for each batch. The rules and their order are the function's:
 * the profile itself, a block either way, then a follow both ways. Only a
 * complete answer is given. The database spells an id in lower case, so ids
 * are compared in lower case and answered as they were asked.
 */
export async function socialRelationshipsWithProfiles(
  profileId: string,
  otherIds: readonly string[],
): Promise<ReadonlyMap<string, SocialRelationshipState> | "unavailable"> {
  if (!isProfileId(profileId) || !otherIds.every(isProfileId)) return "unavailable";
  const reader = profileId.toLowerCase();
  const others = [...new Set(otherIds.map((id) => id.toLowerCase()))].filter((id) => id !== reader);
  const blocked = new Set<string>();
  const following = new Set<string>();
  const followers = new Set<string>();
  try {
    const admin = requireSupabaseAdmin();
    const complete = await Promise.all(groupsOf(others, RELATIONSHIP_BATCH).map(async (group) => {
      const list = `(${group.join(",")})`;
      const [blocks, out, back] = await Promise.all([
        admin.from("social_blocks").select("blocker_profile_id, blocked_profile_id").or(
          `and(blocker_profile_id.eq.${reader},blocked_profile_id.in.${list}),` +
          `and(blocker_profile_id.in.${list},blocked_profile_id.eq.${reader})`,
        ),
        admin.from("follows").select("followee_id").eq("follower_id", reader).in("followee_id", group),
        admin.from("follows").select("follower_id").eq("followee_id", reader).in("follower_id", group),
      ]);
      if (blocks.error || out.error || back.error || !blocks.data || !out.data || !back.data) return false;
      for (const row of blocks.data) {
        blocked.add(row.blocker_profile_id === reader ? row.blocked_profile_id : row.blocker_profile_id);
      }
      for (const row of out.data) following.add(row.followee_id);
      for (const row of back.data) followers.add(row.follower_id);
      return true;
    }));
    if (complete.includes(false)) return "unavailable";
  } catch {
    return "unavailable";
  }
  const relationship = (id: string): SocialRelationshipState =>
    id === reader ? "self"
      : blocked.has(id) ? "blocked"
      : following.has(id) && followers.has(id) ? "mutual" : "not_mutual";
  return new Map(otherIds.map((id) => [id, relationship(id.toLowerCase())]));
}
