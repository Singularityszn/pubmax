// Directed follow graph over profiles. ONE interface, TWO implementations
// (process-memory + Supabase public.follows), same seam pattern as the other
// stores. Each handle supplied by the caller resolves to a profile row, created
// lazily via ProfileStore.ensure. Edges reference profile ids, matching the
// follows FKs in migration 0006.
//
// The store does not authorise callers. Each write caller must verify the
// follower's account identity before using the store. See followWrite.server.ts
// for the caller boundaries.

import { forgetAvailabilityPair } from "@/lib/friendAvailabilityMemory";
import { normalizeHandle } from "@/lib/profiles";
import {
  memoryProfileStore,
  supabaseProfileStore,
  type ProfileStore,
} from "@/lib/profileStore";
import { admin, isUniqueViolation, selectStore } from "@/lib/storeBackend";

export type FollowCounts = { followers: number; following: number };

export type FollowStore = {
  /** Follow followee as follower (idempotent). Returns true when now following. */
  follow(followerHandle: string, followeeHandle: string): Promise<boolean>;
  /**
   * Atomically return "created" for a new edge, "already" for an existing edge,
   * or "self" for a refused self-follow. Other storage failures throw.
   */
  followIfNew(followerHandle: string, followeeHandle: string): Promise<"created" | "already" | "self">;
  /** Remove the edge (idempotent). Returns true when no longer following. */
  unfollow(followerHandle: string, followeeHandle: string): Promise<boolean>;
  /** Does follower currently follow followee? */
  isFollowing(followerHandle: string, followeeHandle: string): Promise<boolean>;
  /** Follower + following counts for a handle (0/0 for an unknown handle). */
  counts(handle: string): Promise<FollowCounts>;
  /**
   * The HANDLES this handle follows (its followees). Resolves handle → profile →
   * followee edges → followee profile handles. Returns [] for an unknown handle.
   */
  listFollowing(handle: string): Promise<string[]>;
  /**
   * The HANDLES that follow this handle (its followers). The mirror of
   * listFollowing. Returns [] for an unknown handle. Used by the public
   * /api/profiles/[handle]/followers route and the mutual-follow computation.
   */
  listFollowers(handle: string): Promise<string[]>;
  /**
   * The viewer's "lot": handles in a MUTUAL follow with this handle (each side
   * follows the other). The intersection of listFollowing and listFollowers.
   * This — not a one-way follow — is the Social Loop's definition of a friend.
   */
  listMutuals(handle: string): Promise<string[]>;
  /**
   * The follow edges between this handle and ONLY the given handles: which of
   * them it follows, and which of them follow it. Bounded by `others`, so a
   * caller labelling a few rows never reads the whole graph. Empty sets for an
   * unknown handle.
   */
  edgesWith(handle: string, others: readonly string[]): Promise<FollowEdges>;
  /**
   * listMutuals for each of the given handles, keyed by normalised handle.
   * The durable backend pages both edge directions for these handles.
   */
  mutualsAmong(handles: readonly string[]): Promise<Map<string, string[]>>;
};

export type FollowEdges = { following: Set<string>; followers: Set<string> };

function emptyEdges(): FollowEdges {
  return { following: new Set(), followers: new Set() };
}

function uniqueHandles(handles: readonly string[]): string[] {
  return [...new Set(handles.map((h) => normalizeHandle(h)).filter(Boolean))];
}

// The mutual set is the intersection of who a handle follows and who follows it.
// Shared by both backends so "your lot" means the same thing everywhere.
function intersectHandles(following: string[], followers: string[]): string[] {
  const followerSet = new Set(followers.map((h) => normalizeHandle(h)));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of following) {
    const h = normalizeHandle(raw);
    if (h && followerSet.has(h) && !seen.has(h)) {
      seen.add(h);
      out.push(h);
    }
  }
  return out;
}

const TABLE = "follows";
const PROFILES = "profiles";

/** Rows asked for per request. The server may answer fewer, so paging advances by what came back. */
const PAGE_ROWS = 1000;

type EdgeRow = { id: string; followee_id?: string; follower?: { handle?: unknown } | null; followee?: { handle?: unknown } | null };
type EdgePage = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> & {
  order(column: "id"): EdgePage;
  limit(rows: number): EdgePage;
  gt(column: "id", id: string): EdgePage;
};

/**
 * Every row a read matches. PostgREST caps each response without an error, so
 * one request can drop edges. Pages run in a stable order until one is empty.
 */
async function allEdgeRows(page: () => EdgePage): Promise<EdgeRow[]> {
  const rows: EdgeRow[] = [];
  let cursor: string | undefined;
  for (;;) {
    const query = page().order("id").limit(PAGE_ROWS);
    const { data, error } = await (cursor ? query.gt("id", cursor) : query);
    if (error) throw new Error(error.message);
    if (!data?.length) return rows;
    for (const row of data as EdgeRow[]) {
      rows.push(row);
      cursor = row.id;
    }
  }
}

/** Ids per PostgREST `.in(...)`: the list travels in the request line. */
const ID_BATCH_SIZE = 100;

function idBatches(ids: readonly string[]): string[][] {
  const batches: string[][] = [];
  for (let at = 0; at < ids.length; at += ID_BATCH_SIZE) batches.push(ids.slice(at, at + ID_BATCH_SIZE));
  return batches;
}

async function profileIdBatches(handles: readonly string[]): Promise<string[][]> {
  const profiles = await supabaseProfileStore.getDiscoveryProfilesByHandles(handles);
  return idBatches([...profiles.values()].map((profile) => profile.id));
}

/** The ids of the profiles this profile follows, in lists that each fit one `.in(...)`. Durable store only. */
export async function followedProfileIdBatches(profileId: string): Promise<string[][]> {
  const rows = await allEdgeRows(() => admin().from(TABLE).select("id, followee_id").eq("follower_id", profileId));
  return idBatches(rows.flatMap((row) => row.followee_id ? [row.followee_id] : []));
}

function edgeHandle(side: EdgeRow["follower"]): string {
  return normalizeHandle(String(side?.handle ?? ""));
}

// A self-follow is nonsense (and rejected by follows_no_self_chk). Normalise both
// handles and report when they collapse to the same identity so callers can 400.
export function isSelfFollow(a: string, b: string): boolean {
  const x = normalizeHandle(a);
  const y = normalizeHandle(b);
  return x !== "" && x === y;
}

// ── Supabase implementation ──────────────────────────────────────────────────
const supabaseFollowStore: FollowStore = {
  async follow(followerHandle, followeeHandle) {
    return (await this.followIfNew(followerHandle, followeeHandle)) !== "self";
  },

  async followIfNew(followerHandle, followeeHandle) {
    if (isSelfFollow(followerHandle, followeeHandle)) return "self";
    const follower = await supabaseProfileStore.ensure(followerHandle);
    const followee = await supabaseProfileStore.ensure(followeeHandle);
    const { error } = await admin()
      .from(TABLE)
      .insert({ follower_id: follower.id, followee_id: followee.id });
    // A duplicate edge means "already following" — an idempotent success, not an
    // error. Every other insert error is real.
    if (error && !isUniqueViolation(error)) throw new Error(error.message);
    return error ? "already" : "created";
  },

  async unfollow(followerHandle, followeeHandle) {
    const follower = await supabaseProfileStore.getByHandle(followerHandle);
    const followee = await supabaseProfileStore.getByHandle(followeeHandle);
    // If either side has no profile there is nothing to unfollow — idempotent.
    if (!follower || !followee) return true;
    const { error } = await admin()
      .from(TABLE)
      .delete()
      .eq("follower_id", follower.id)
      .eq("followee_id", followee.id);
    if (error) throw new Error(error.message);
    return true;
  },

  async isFollowing(followerHandle, followeeHandle) {
    const [follower, followee] = await Promise.all([
      supabaseProfileStore.getByHandle(followerHandle),
      supabaseProfileStore.getByHandle(followeeHandle),
    ]);
    if (!follower || !followee) return false;
    const { data, error } = await admin()
      .from(TABLE)
      .select("id")
      .eq("follower_id", follower.id)
      .eq("followee_id", followee.id)
      .limit(1);
    if (error) throw new Error(error.message);
    return (data ?? []).length > 0;
  },

  async counts(handle) {
    const profile = await supabaseProfileStore.getByHandle(handle);
    if (!profile) return { followers: 0, following: 0 };
    // head:true + count:exact = a COUNT query, no rows shipped back.
    const [followers, following] = await Promise.all([
      admin().from(TABLE).select("id", { count: "exact", head: true }).eq("followee_id", profile.id),
      admin().from(TABLE).select("id", { count: "exact", head: true }).eq("follower_id", profile.id),
    ]);
    if (followers.error) throw new Error(followers.error.message);
    if (following.error) throw new Error(following.error.message);
    return { followers: followers.count ?? 0, following: following.count ?? 0 };
  },

  async listFollowing(handle) {
    const profile = await supabaseProfileStore.getByHandle(handle);
    if (!profile) return [];
    // One join: the followee rows this profile follows, embedding each followee's
    // handle from public.profiles (the FK follows.followee_id → profiles.id).
    const rows = await allEdgeRows(() =>
      admin()
        .from(TABLE)
        .select("id, followee:followee_id ( handle )")
        .eq("follower_id", profile.id),
    );
    return rows.map((row) => edgeHandle(row.followee)).filter(Boolean);
  },

  async listFollowers(handle) {
    const profile = await supabaseProfileStore.getByHandle(handle);
    if (!profile) return [];
    // The mirror join: the follower rows pointing AT this profile, embedding each
    // follower's handle (FK follows.follower_id → profiles.id).
    const rows = await allEdgeRows(() =>
      admin()
        .from(TABLE)
        .select("id, follower:follower_id ( handle )")
        .eq("followee_id", profile.id),
    );
    return rows.map((row) => edgeHandle(row.follower)).filter(Boolean);
  },

  async listMutuals(handle) {
    const [following, followers] = await Promise.all([
      this.listFollowing(handle),
      this.listFollowers(handle),
    ]);
    return intersectHandles(following, followers);
  },

  async edgesWith(handle, others) {
    const wanted = uniqueHandles(others);
    if (wanted.length === 0) return emptyEdges();
    const profile = await supabaseProfileStore.getByHandle(handle);
    if (!profile) return emptyEdges();
    // Two bounded reads that start from the named profiles: one index probe
    // per handle. A read that starts from this profile's edges and filters on
    // the embedded handle reads every edge the profile has.
    const [out, back] = await Promise.all([
      admin()
        .from(PROFILES)
        .select("handle, follows!follows_followee_id_fkey!inner ( id )")
        .in("handle", wanted)
        .eq("follows.follower_id", profile.id),
      admin()
        .from(PROFILES)
        .select("handle, follows!follows_follower_id_fkey!inner ( id )")
        .in("handle", wanted)
        .eq("follows.followee_id", profile.id),
    ]);
    if (out.error) throw new Error(out.error.message);
    if (back.error) throw new Error(back.error.message);
    const handlesOf = (rows: unknown[] | null) =>
      (rows ?? []).map((row) => edgeHandle(row as EdgeRow["follower"])).filter(Boolean);
    return { following: new Set(handlesOf(out.data)), followers: new Set(handlesOf(back.data)) };
  },

  async mutualsAmong(handles) {
    const wanted = uniqueHandles(handles);
    if (wanted.length === 0) return new Map();
    const batches = await profileIdBatches(wanted);
    // The filter is on the edge's own id column. A filter on the embedded
    // handle makes Postgres read the whole table.
    const edgesOf = async (side: "follower_id" | "followee_id") => {
      const rows: EdgeRow[] = [];
      for (const ids of batches) {
        const page = await allEdgeRows(() =>
          admin()
            .from(TABLE)
            .select("id, follower:follower_id ( handle ), followee:followee_id ( handle )")
            .in(side, ids),
        );
        for (const row of page) rows.push(row);
      }
      return rows;
    };
    // Who each named profile follows, and who follows each.
    const [out, back] = await Promise.all([edgesOf("follower_id"), edgesOf("followee_id")]);
    const pairs = (rows: EdgeRow[]) => rows.map((row) => [edgeHandle(row.follower), edgeHandle(row.followee)] as const);
    const following = new Map<string, string[]>();
    const followers = new Map<string, string[]>();
    const add = (map: Map<string, string[]>, key: string, value: string) => {
      const list = map.get(key);
      if (list) list.push(value);
      else map.set(key, [value]);
    };
    for (const [from, to] of pairs(out)) if (from && to) add(following, from, to);
    for (const [from, to] of pairs(back)) if (from && to) add(followers, to, from);
    return new Map(
      wanted.map((handle) => [handle, intersectHandles(following.get(handle) ?? [], followers.get(handle) ?? [])]),
    );
  },
};

// ── In-memory implementation ─────────────────────────────────────────────────
// Edges as a Set of "followerId>followeeId" keys. Resets on restart.
const memoryEdges = new Set<string>();
// Reverse index: profile id → normalized handle, so listFollowing can resolve a
// followee id (all the edge set carries) back to a handle without a scan or a
// getById on ProfileStore. Filled from the handles already in scope whenever an
// edge is created (follow ensures both profiles), and never trimmed — an id that
// once had a handle keeps it for the process lifetime.
const memoryHandleById = new Map<string, string>();

function edgeKey(followerId: string, followeeId: string): string {
  return `${followerId}>${followeeId}`;
}

function makeMemoryFollowStore(profiles: ProfileStore): FollowStore {
  return {
    async follow(followerHandle, followeeHandle) {
      return (await this.followIfNew(followerHandle, followeeHandle)) !== "self";
    },
    async followIfNew(followerHandle, followeeHandle) {
      if (isSelfFollow(followerHandle, followeeHandle)) return "self";
      const follower = await profiles.ensure(followerHandle);
      const followee = await profiles.ensure(followeeHandle);
      const key = edgeKey(follower.id, followee.id);
      if (memoryEdges.has(key)) return "already";
      memoryEdges.add(key);
      // Record both ids' handles so listFollowing can map a followee id → handle.
      memoryHandleById.set(follower.id, normalizeHandle(follower.handle));
      memoryHandleById.set(followee.id, normalizeHandle(followee.handle));
      return "created";
    },
    async unfollow(followerHandle, followeeHandle) {
      const follower = await profiles.getByHandle(followerHandle);
      const followee = await profiles.getByHandle(followeeHandle);
      if (follower && followee && memoryEdges.delete(edgeKey(follower.id, followee.id))) {
        forgetAvailabilityPair(follower.id, followee.id);
      }
      return true;
    },
    async isFollowing(followerHandle, followeeHandle) {
      const follower = await profiles.getByHandle(followerHandle);
      const followee = await profiles.getByHandle(followeeHandle);
      if (!follower || !followee) return false;
      return memoryEdges.has(edgeKey(follower.id, followee.id));
    },
    async counts(handle) {
      const profile = await profiles.getByHandle(handle);
      if (!profile) return { followers: 0, following: 0 };
      let followers = 0;
      let following = 0;
      for (const key of memoryEdges) {
        const [from, to] = key.split(">");
        if (to === profile.id) followers += 1;
        if (from === profile.id) following += 1;
      }
      return { followers, following };
    },
    async listFollowing(handle) {
      const profile = await profiles.getByHandle(handle);
      if (!profile) return [];
      // Collect the followee ids this profile follows, then resolve each back to
      // its handle via the reverse index (the edge set carries ids only).
      const handles: string[] = [];
      for (const key of memoryEdges) {
        const [from, to] = key.split(">");
        if (from !== profile.id || to === undefined) continue;
        const h = memoryHandleById.get(to);
        if (h) handles.push(h);
      }
      return handles;
    },
    async listFollowers(handle) {
      const profile = await profiles.getByHandle(handle);
      if (!profile) return [];
      // The edges pointing AT this profile; resolve each follower id → handle.
      const handles: string[] = [];
      for (const key of memoryEdges) {
        const [from, to] = key.split(">");
        if (to !== profile.id || from === undefined) continue;
        const h = memoryHandleById.get(from);
        if (h) handles.push(h);
      }
      return handles;
    },
    async listMutuals(handle) {
      const [following, followers] = await Promise.all([
        this.listFollowing(handle),
        this.listFollowers(handle),
      ]);
      return intersectHandles(following, followers);
    },
    async edgesWith(handle, others) {
      const edges = emptyEdges();
      const profile = await profiles.getByHandle(handle);
      if (!profile) return edges;
      for (const other of uniqueHandles(others)) {
        const target = await profiles.getByHandle(other);
        if (!target) continue;
        if (memoryEdges.has(edgeKey(profile.id, target.id))) edges.following.add(other);
        if (memoryEdges.has(edgeKey(target.id, profile.id))) edges.followers.add(other);
      }
      return edges;
    },
    async mutualsAmong(handles) {
      const wanted = uniqueHandles(handles);
      const lists = await Promise.all(wanted.map((handle) => this.listMutuals(handle)));
      return new Map(wanted.map((handle, index) => [handle, lists[index] ?? []]));
    },
  };
}

export const memoryFollowStore: FollowStore = makeMemoryFollowStore(memoryProfileStore);

/** The single backend selection point (mirrors the other stores). */
export function followStore(): FollowStore {
  return selectStore(memoryFollowStore, supabaseFollowStore);
}

/** Test-only: clear the in-memory edge set + handle index between cases. */
export function __resetMemoryFollows(): void {
  memoryEdges.clear();
  memoryHandleById.clear();
}

/** Synchronous commit after the invite service validates both owned profiles. */
export function commitMemoryMutualFollow(first: { id: string; handle: string }, second: { id: string; handle: string }): void {
  if (first.id === second.id) return;
  memoryEdges.add(edgeKey(first.id, second.id));
  memoryEdges.add(edgeKey(second.id, first.id));
  memoryHandleById.set(first.id, first.handle);
  memoryHandleById.set(second.id, second.handle);
}
