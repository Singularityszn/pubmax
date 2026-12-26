import "server-only";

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

/** Read both directions in one snapshot. Only a complete answer can clear a pair. */
export async function readSocialBlocksBetween(
  firstIds: readonly string[],
  secondIds: readonly string[],
  signal?: AbortSignal,
): Promise<BlockCheck> {
  const first = new Set(firstIds);
  const second = new Set(secondIds);
  const inScope = (a: string, b: string) =>
    (first.has(a) && second.has(b)) || (first.has(b) && second.has(a));
  const denyAll = () => true;
  if (signal?.aborted || !first.size || !second.size) return denyAll;
  if (!firstIds.every(isProfileId) || !secondIds.every(isProfileId)) return denyAll;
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
      return denyAll;
    }
    const blocks = new Set<string>();
    for (const { blocker_profile_id: a, blocked_profile_id: b } of data) {
      if (!inScope(a, b)) return denyAll;
      blocks.add(`${a}:${b}`);
      blocks.add(`${b}:${a}`);
    }
    return (a, b) => !inScope(a, b) || socialMemoryBlocked(a, b) || blocks.has(`${a}:${b}`);
  } catch {
    return denyAll;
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
