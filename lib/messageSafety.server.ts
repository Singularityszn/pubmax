import "server-only";

import { isHandleAccountWithdrawn } from "@/lib/accountPublicAccess.server";
import { publicApiError } from "@/lib/apiError";
import { isMutual, resolveFollowRelation } from "@/lib/followRelation";
import { followStore } from "@/lib/followStore";
import { messagesStore } from "@/lib/messagesStore";
import {
  MESSAGE_BLOCKED_LINE,
  MESSAGE_MATES_ONLY_LINE,
  MESSAGE_SUSPENDED_REFUSAL,
} from "@/lib/messageSafety";
import { profileStore } from "@/lib/profileStore";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

export async function messageSuspendedRefusal(
  handle: string,
  isWithdrawn: (handle: string) => Promise<boolean> = isHandleAccountWithdrawn,
): Promise<Response | null> {
  let withdrawn: boolean;
  try {
    withdrawn = await isWithdrawn(handle);
  } catch {
    return publicApiError("Messages aren't working right now. Try again.", "UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  return withdrawn ? publicApiError(MESSAGE_SUSPENDED_REFUSAL, "ACCOUNT_SUSPENDED", 403) : null;
}

/**
 * Whether ANY two of these profiles have a block between them, in either
 * direction. One read for a pair or a whole group. A block is keyed on the
 * profile, so a handle with no profile row can hold no block.
 */
async function anyBlockAmong(
  profileIds: readonly string[],
): Promise<boolean | "unavailable"> {
  const ids = [...new Set(profileIds.filter(Boolean))];
  if (ids.length < 2) return false;
  if (!isSupabaseConfigured()) {
    return ids.some((first, index) => ids.slice(index + 1).some((second) => socialMemoryBlocked(first, second)));
  }
  try {
    const { data, error } = await requireSupabaseAdmin()
      .from("social_blocks")
      .select("blocker_profile_id")
      .in("blocker_profile_id", ids)
      .in("blocked_profile_id", ids)
      .limit(1);
    if (error) throw error;
    return (data ?? []).length > 0;
  } catch {
    return "unavailable";
  }
}

/** The handles' profile ids, or null when the profile store could not answer. */
async function profileIdsFor(handles: readonly string[]): Promise<string[] | null> {
  try {
    const profiles = await Promise.all(handles.map((handle) => profileStore().getByHandle(handle)));
    return profiles.flatMap((profile) => (profile ? [profile.id] : []));
  } catch {
    return null;
  }
}

/**
 * The one block refusal for a message door. It never says who blocked whom:
 * the same 403 and the same sentence answer both directions and a group.
 */
export async function messageBlockRefusal(handles: readonly string[]): Promise<Response | null> {
  const ids = await profileIdsFor(handles);
  const blocked = ids === null ? "unavailable" : await anyBlockAmong(ids);
  if (blocked === "unavailable") {
    return publicApiError("Messages aren't working right now. Try again.", "UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  return blocked ? publicApiError(MESSAGE_BLOCKED_LINE, "MESSAGE_BLOCKED", 403) : null;
}

/**
 * The mates-only refusal for a NEW conversation. The
 * opener must be mates with every other person in it: a pair, or each member
 * of a group. One bounded read of the follow edges, and `lib/followRelation.ts`
 * stays the only place that decides what "mates" means. A follow store we
 * cannot read refuses with a retryable 503 rather than admitting.
 */
export async function messageMatesRefusal(
  opener: string,
  others: readonly string[],
): Promise<Response | null> {
  const people = [...new Set(others.filter((other) => other && other !== opener))];
  if (people.length === 0) return null;
  let edges: Awaited<ReturnType<ReturnType<typeof followStore>["edgesWith"]>>;
  try {
    edges = await followStore().edgesWith(opener, people);
  } catch {
    return publicApiError("Messages aren't working right now. Try again.", "UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  const allMates = people.every((other) =>
    isMutual(
      resolveFollowRelation({
        viewerFollowing: edges.following.has(other),
        followsViewer: edges.followers.has(other),
      }),
    ),
  );
  return allMates ? null : publicApiError(MESSAGE_MATES_ONLY_LINE, "MESSAGE_MATES_ONLY", 403);
}

/**
 * Whom the viewer can message now, by the rule `messageNewPairMatesRefusal`
 * applies: a friend, or somebody they already have a chat with. A read that
 * fails keeps everybody, and the send then gives its own answer.
 */
export async function messageableHandles(viewer: string, others: readonly string[]): Promise<Set<string>> {
  const people = [...new Set(others)];
  if (people.length === 0) return new Set();
  try {
    const edges = await followStore().edgesWith(viewer, people);
    const open = await Promise.all(people.map(async (other) =>
      (edges.following.has(other) && edges.followers.has(other)) || await messagesStore().findConversation(viewer, other) !== null));
    return new Set(people.filter((_, index) => open[index]));
  } catch {
    return new Set(people);
  }
}

/**
 * The mates-only refusal for a direct pair. Only a NEW conversation needs
 * mates: a pair that already has one keeps reaching it (the profile Message
 * button and the recipient dialog open it by pair), as sending into it by id
 * always could. A store that cannot say whether the pair has one refuses with
 * a retryable 503 rather than guessing.
 */
export async function messageNewPairMatesRefusal(
  opener: string,
  other: string,
): Promise<Response | null> {
  let existing: string | null;
  try {
    existing = await messagesStore().findConversation(opener, other);
  } catch {
    return publicApiError("Messages aren't working right now. Try again.", "UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  if (existing) return null;
  return messageMatesRefusal(opener, [other]);
}
