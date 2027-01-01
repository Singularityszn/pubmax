import "server-only";

import { callerUserId } from "@/lib/authServer";
import { socialConnectionStore } from "@/lib/socialConnectionStore";
import { discoveryBlocked, shownToStrangers } from "@/lib/peopleYouMayKnow.server";
import { messageableHandles } from "@/lib/messageSafety.server";
import { followStore, type FollowEdges } from "@/lib/followStore";
import { resolveFollowRelation, type FollowRelation } from "@/lib/followRelation";
import { normalizeHandle } from "@/lib/profiles";
import { isProfileNameQuery, profilesByName } from "@/lib/profileNameSearch.server";
import {
  filterProfilesWithdrawnFromPublic,
  withdrawnHandles,
} from "@/lib/accountPublicAccess.server";
import {
  isProfileTombstoned,
  profileStore,
  publicOwnedImageUrl,
  type ProfileRecord,
} from "@/lib/profileStore";

const SEARCH_LIMIT = 8;

export type PublicMatch = {
  id: string;
  handle: string;
  displayName?: string;
  avatarUrl?: string;
  /** What the asking viewer is to this match; absent when nobody was named. */
  relation?: FollowRelation;
  /** Whether the signed-in caller can open a chat with them; only when asked with `chats=1`. */
  canMessage?: boolean;
};

function toPublicMatch(profile: ProfileRecord): PublicMatch {
  const avatarUrl = publicOwnedImageUrl(profile, "avatar");
  return {
    id: profile.id,
    handle: profile.handle,
    ...(profile.displayName ? { displayName: profile.displayName } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
  };
}

/**
 * Where each match stands with the viewer, from the two follow edges.
 *
 * `?viewer=` is the follow control's own convenience, self-asserted exactly as
 * it is on the public profile read, and it may decide what a button says and
 * never what a body carries. Both edges are already public through
 * `/following` and `/lot`, so this adds a round trip's worth of convenience and
 * no disclosure. A withdrawn viewer answers like one who never existed.
 */
async function withRelations(
  matches: PublicMatch[],
  viewer: string,
): Promise<PublicMatch[]> {
  if (!viewer || matches.length === 0) return matches;
  let edges: FollowEdges;
  try {
    if ((await withdrawnHandles([viewer])).has(viewer)) return matches;
    edges = await followStore().edgesWith(
      viewer,
      matches.map((match) => match.handle),
    );
  } catch {
    // A follow state that could not be read is no state: the match still shows,
    // and its button says what it said before relations existed.
    return matches;
  }
  return matches.map((match) =>
    match.handle === viewer
      ? match
      : {
          ...match,
          relation: resolveFollowRelation({
            viewerFollowing: edges.following.has(match.handle),
            followsViewer: edges.followers.has(match.handle),
          }),
        },
  );
}

/**
 * Exact opted-in social-username owners rank first, then claimed handle prefixes,
 * then display names.
 * The limit applies after that order, so an exact match never falls off the list.
 */
export async function readProfileSearch(request: Request, q: string): Promise<PublicMatch[]> {
  const store = profileStore();
  const rows: ProfileRecord[] = [];
  const owners = /\s/.test(q) ? [] : await socialConnectionStore().findDiscoverableOwners(q);
  for (const owner of owners) {
    const handle = await store.getHandleByUserId(owner);
    const profile = handle ? await store.getByHandle(handle) : null;
    if (profile && !rows.some((row) => row.id === profile.id)) rows.push(profile);
  }
  const prefixes = /^[a-z0-9_]+$/.test(q) ? await store.searchClaimedByHandlePrefix(q, SEARCH_LIMIT) : [];
  rows.push(...prefixes.filter((row) => !rows.some((exact) => exact.id === row.id)));
  const userId = await callerUserId(request);
  const viewerHandle = userId ? await store.getHandleByUserId(userId) : null;
  const viewerProfile = viewerHandle ? await store.getByHandle(viewerHandle) : null;
  if (userId && !viewerProfile) return [];
  const visible: ProfileRecord[] = [];
  const show = async (found: readonly ProfileRecord[]) => {
    const live = found.filter(
      (row) => Boolean(row.userId) && shownToStrangers(row) && !isProfileTombstoned(row) && !visible.some((held) => held.id === row.id),
    );
    for (const row of await filterProfilesWithdrawnFromPublic(live)) {
      if (visible.length >= SEARCH_LIMIT) return;
      if (viewerProfile && await discoveryBlocked(viewerProfile, row).catch(() => true)) continue;
      visible.push(row);
    }
  };
  await show(rows);
  if (isProfileNameQuery(q) && visible.length < SEARCH_LIMIT) {
    for await (const page of profilesByName(q)) {
      await show(page);
      if (visible.length >= SEARCH_LIMIT) break;
    }
  }
  const matches = visible.map(toPublicMatch);
  const params = new URL(request.url).searchParams;
  const answer = await withRelations(matches, normalizeHandle(params.get("viewer") ?? ""));
  // Who somebody has chatted with is private, so only the verified caller is told.
  if (!viewerHandle || params.get("chats") !== "1") return answer;
  const open = await messageableHandles(viewerHandle, answer.map((match) => match.handle));
  return answer.map((match) => ({ ...match, canMessage: open.has(match.handle) }));
}
