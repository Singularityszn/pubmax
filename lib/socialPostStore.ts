import "server-only";

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { followStore } from "@/lib/followStore";
import { normalizeHandle } from "@/lib/profiles";
import { profileStore } from "@/lib/profileStore";
import { HIDDEN_NAME_NO_TAGS_MESSAGE, hiddenNamePostRefusal } from "@/lib/socialHiddenName";
import {
  featureRequestFromLatestUpdate,
  socialPostModerationClaim,
  socialPostDTO,
  type SocialPost,
  type SocialPostFeatureRequest,
  type SocialPostDTO,
  type SocialPostFields,
  type SocialPostModerationState,
  type SocialPostStatus,
} from "@/lib/socialPosts";
import { requireSupabaseAdmin, requiresSupabaseStore } from "@/lib/supabase";
import { isMissingTableSchema, onMissingDurableWrite, selectStore } from "@/lib/storeBackend";
import { moderationJobShouldRetry, moderationRetryBackoffMs } from "@/lib/moderationRetry";
import { trustedSigningKey } from "@/lib/trustedSigningKey.server";
import { socialRelationshipBetweenProfiles } from "@/lib/socialRelationships.server";
import { signSocialPhotoObject } from "@/lib/socialPostMedia.server";
import { socialMemoryBlockedProfiles, socialMemoryMutedProfiles } from "@/lib/socialBlockMemory";
import { matchesSocialPostFeedSelection, type SocialPostFeedLane } from "@/lib/socialPostFeedMembership";
import { isLondonLaneArea } from "@/lib/socialLondonLane";
import { compareSocialPostPositions, type SocialPostPage } from "@/lib/socialPostWindow";
import { memoryVideoUploadReceiver, SocialPostVideoError, type SocialVideoClip } from "@/lib/socialPostVideoStore";

export type SocialPostActor = {
  accountId: string;
  profileId: string;
  handle: string;
};

export type SocialPostRelationships = {
  followingProfileIds: Set<string>;
  mutualProfileIds: Set<string>;
  blockedProfileIds?: Set<string>;
  /**
   * Accounts the viewer has muted. One-way and private: a muted author's posts
   * leave the viewer's lanes and nothing else changes, so a direct read, a
   * follow and the author's own view are untouched (`read_social_post_feed`).
   */
  mutedProfileIds?: Set<string>;
};

type SocialPostFeedInput = {
  lane: SocialPostFeedLane;
  area?: string;
  /**
   * One normalised hashtag (`normalizeSocialHashtag`). Honoured on the
   * Across-town lane only; the route refuses it anywhere else.
   */
  tag?: string | null;
  cursor?: string | null;
  limit?: number;
};

type SocialPostAuthorInput = {
  cursor?: string | null;
  limit?: number;
};

/** Whose posts a profile's Posts section reads. */
type SocialPostAuthor = { profileId: string; handle: string };

type SocialPostFeedPage = {
  posts: SocialPostDTO[];
  nextCursor: string | null;
};

export type SocialPostServerProjection = {
  post: SocialPostDTO;
  authorProfileId: string;
  /**
   * The author's REAL handle, even when the post hides it. Server-only: it is
   * how a list built from this projection checks a withdrawn author before
   * the name comes off, and it never reaches a viewer.
   */
  authorHandle: string;
};

export type SocialPostModerationAdapter = {
  moderate(input: { postId: string; text: string; imageUrl?: string }): Promise<{
    decision: "approved" | "needs_review";
  }>;
};

export type SocialPostModerationResult = {
  processed: number;
  approved: number;
  needsReview: number;
  retried: number;
  terminalErrors: number;
};

/** Operator view of the moderation job queue (Social Launch WP4 alert lane). */
type SocialPostModerationBacklog = {
  pending: number;
  strandedTerminal: number;
  oldestPendingAgeMs: number | null;
};

type SocialPostWriteMedia = {
  mediaId: string;
  objectKey: string;
  sha256: string;
  width: number;
  height: number;
  byteSize: number;
};

type SocialPostCreateOptions = {
  media?: SocialPostWriteMedia;
  video?: SocialVideoClip & { uploadId: string };
  tagHandles?: string[];
  idempotencyKey?: string;
  requestDigest?: string;
  replayExistingMedia?: boolean;
};
type SocialPostEditOptions = SocialPostCreateOptions & { existingPhotoAltText?: string };

export class SocialPostStoreError extends Error {
  constructor(
    public readonly code:
      | "INVALID_CURSOR"
      | "NOT_FOUND"
      | "FORBIDDEN"
      | "EDIT_CONFLICT"
      | "IDEMPOTENCY_CONFLICT"
      | "INVALID_POST"
      | "HIDDEN_NAME_UNAVAILABLE",
    message: string,
  ) {
    super(message);
  }
}

type RelationshipResolver = (actor: SocialPostActor) => Promise<SocialPostRelationships>;
type CursorLane = SocialPostFeedLane | "author" | "london";
type Cursor = {
  v: 1;
  lane: CursorLane;
  area: string | null;
  createdAt: string;
  id: string;
};

export type SocialPostStore = {
  create(actor: SocialPostActor, fields: SocialPostFields, options?: SocialPostCreateOptions): Promise<SocialPostDTO>;
  edit(
    id: string,
    actor: SocialPostActor,
    expectedMutationVersion: number,
    changes: Partial<SocialPostFields>,
    moderationSensitive: boolean,
    options?: SocialPostEditOptions,
  ): Promise<SocialPostDTO>;
  remove(id: string, actor: SocialPostActor, expectedMutationVersion: number, idempotencyKey: string): Promise<boolean>;
  read(id: string, viewer: SocialPostActor): Promise<SocialPostDTO | null>;
  readOwned(id: string, owner: SocialPostActor): Promise<SocialPostDTO | null>;
  /**
   * Every post this account still has, newest first, at most `limit`: its own
   * outbox, whatever the visibility, moderation state or a moderator's hide.
   * A post the author removed is gone and is not listed. This is the owner's
   * read behind the account export and nothing else may serve a viewer with it.
   */
  listOwned(owner: SocialPostActor, limit: number): Promise<SocialPostDTO[]>;
  readServerProjection(id: string, viewer: SocialPostActor): Promise<SocialPostServerProjection | null>;
  feed(viewer: SocialPostActor, input: SocialPostFeedInput): Promise<SocialPostPage>;
  /**
   * ONE AUTHOR'S POSTS, as this viewer may read them: the profile's Posts
   * section. Anyone verified reads the public ones, a mutual follow also reads
   * the friends ones, and the owner reads every visible post of their own,
   * private and still-in-review included. A hidden-name post is the owner's
   * alone here: listing it under the author's name would undo the choice.
   * A block in either direction reads as an empty page. Mutes do not apply:
   * opening somebody's profile is a direct read, not a lane.
   */
  authorFeed(
    viewer: SocialPostActor,
    author: SocialPostAuthor,
    input: SocialPostAuthorInput,
  ): Promise<SocialPostFeedPage>;
  /**
   * THE LONDON LANE, read by nobody (captain decision 7, 1 Nov 2026): the
   * Across-town rule for a reader who follows, blocks and mutes nobody, narrowed
   * to posts tagged a London patch whose author's account is PUBLIC and still
   * here. `keepLondonLane` is the whole rule. Newest first, paged like a lane,
   * and every post is projected for no viewer: no pub, no ownership.
   */
  londonLane(input: SocialPostAuthorInput): Promise<SocialPostFeedPage>;
  /**
   * Whether this photo is the first photo of a post the London lane shows, by
   * the same `keepLondonLane` rule, so the signed-out photo door can never
   * serve a picture the lane would not.
   */
  londonLaneHasPhoto(mediaId: string): Promise<boolean>;
  processModerationQueue(
    adapter: SocialPostModerationAdapter,
    limit?: number,
  ): Promise<SocialPostModerationResult>;
  requeueTerminalModeration(limit?: number): Promise<number>;
  /**
   * Count pending and stranded-terminal moderation jobs for the operator alert
   * lane. A growing backlog or exhausted retries must never read as silence.
   */
  inspectModerationBacklog(nowMs?: number): Promise<SocialPostModerationBacklog>;
  applyFeatureRequestUpdate(
    id: string,
    status: "planned" | "shipped" | "declined",
    staffResponse: string,
  ): Promise<void>;
};

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function rowObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid Social post row.");
  }
  return value as Record<string, unknown>;
}

export function socialPostFromRow(value: unknown): SocialPost {
  const row = rowObject(value);
  return {
    id: String(row.id),
    authorProfileId: String(row.author_profile_id),
    authorHandle: String(row.author_handle),
    kind: row.kind === "feature_request" ? "feature_request" : "standard",
    visibility: row.visibility === "friends" || row.visibility === "private"
      ? row.visibility
      : "public",
    status: row.status === "hidden" || row.status === "removed" ? row.status : "visible",
    body: typeof row.body === "string" ? row.body : "",
    area: typeof row.area_slug === "string" ? row.area_slug as SocialPost["area"] : null,
    venueId: typeof row.venue_id === "string" ? row.venue_id : null,
    hashtags: Array.isArray(row.hashtags) ? row.hashtags.map(String) : [],
    commentPolicy: row.comment_policy === "friends" || row.comment_policy === "locked"
      ? row.comment_policy
      : "open",
    hasVideo: row.has_video === true,
    photo: row.photo_media_id && row.photo_alt_text
      ? { mediaId: String(row.photo_media_id), altText: String(row.photo_alt_text) }
      : null,
    // Absent before migration 0191 is applied, and every row was named then.
    nameHidden: row.author_name_hidden === true,
    moderationState: row.moderation_state === "approved" || row.moderation_state === "needs_review"
      ? row.moderation_state
      : "pending",
    featureRequest: row.kind === "feature_request"
      ? {
          status: row.feature_status === "planned" || row.feature_status === "shipped" || row.feature_status === "declined"
            ? row.feature_status
            : "submitted",
          staffResponse: typeof row.feature_staff_response === "string" ? row.feature_staff_response : null,
        }
      : null,
    revision: Number(row.revision ?? 0),
    mutationVersion: Number(row.mutation_version ?? 0),
    editedAt: typeof row.edited_at === "string" ? row.edited_at : null,
    moderatedAt: typeof row.moderated_at === "string" ? row.moderated_at : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function socialPostServerProjectionFromRow(value: unknown): SocialPostServerProjection {
  return serverProjection(socialPostFromRow(value));
}

function serverProjection(post: SocialPost): SocialPostServerProjection {
  return {
    post: socialPostDTO(post),
    authorProfileId: post.authorProfileId,
    authorHandle: post.authorHandle,
  };
}

/**
 * A cursor is signed under a SCOPE: the viewer's profile id for every signed-in
 * lane, and `LONDON_LANE_CURSOR_SCOPE` for the signed-out lane, so a cursor
 * minted for one reader never pages another reader's lane.
 */
function cursorSignature(encoded: string, scope: string): Buffer {
  return createHmac("sha256", trustedSigningKey())
    .update(`social-post-cursor:v1:${scope}:${encoded}`)
    .digest();
}

function encodeCursor(cursor: Cursor, scope: string): string {
  const encoded = Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
  return `${encoded}.${cursorSignature(encoded, scope).toString("base64url")}`;
}

function decodeCursor(
  raw: string | null | undefined,
  scope: string,
  lane: CursorLane,
  area: string | null,
): Cursor | null {
  if (!raw) return null;
  try {
    if (raw.length > 1_000) throw new Error("invalid");
    const parts = raw.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error("invalid");
    const [encoded, signatureText] = parts;
    const signature = Buffer.from(signatureText, "base64url");
    const expected = cursorSignature(encoded, scope);
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) {
      throw new Error("invalid");
    }
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<Cursor>;
    if (
      parsed.v !== 1 || parsed.lane !== lane ||
      parsed.area !== area || typeof parsed.createdAt !== "string" ||
      !Number.isFinite(Date.parse(parsed.createdAt)) || typeof parsed.id !== "string" || !parsed.id
    ) throw new Error("invalid");
    return parsed as Cursor;
  } catch {
    throw new SocialPostStoreError("INVALID_CURSOR", "That feed page is not valid.");
  }
}

function resolvedLimit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_LIMIT;
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
    throw new SocialPostStoreError("INVALID_CURSOR", "Feed size must be between 1 and 50.");
  }
  return value;
}

function isBefore(post: SocialPost, cursor: Cursor | null): boolean {
  return !cursor || compareSocialPostPositions(post, cursor) > 0;
}

function canRead(
  post: SocialPost,
  viewer: SocialPostActor,
  relationships: SocialPostRelationships,
): boolean {
  if (post.status !== "visible" || post.moderationState !== "approved") return false;
  if (relationships.blockedProfileIds?.has(post.authorProfileId)) return false;
  if (post.authorProfileId === viewer.profileId) return true;
  if (post.visibility === "public") return true;
  if (post.visibility === "friends") return relationships.mutualProfileIds.has(post.authorProfileId);
  return false;
}

function exactVenueAllowed(
  post: SocialPost,
  viewer: SocialPostActor,
  relationships: SocialPostRelationships,
): boolean {
  return post.authorProfileId === viewer.profileId ||
    relationships.mutualProfileIds.has(post.authorProfileId);
}

function projectedPost(
  post: SocialPost,
  viewer: SocialPostActor,
  relationships: SocialPostRelationships,
): SocialPostDTO {
  return socialPostDTO(post, {
    exactVenue: exactVenueAllowed(post, viewer, relationships),
    viewerProfileId: viewer.profileId,
  });
}

async function defaultRelationships(actor: SocialPostActor): Promise<SocialPostRelationships> {
  const graph = followStore();
  const profiles = profileStore();
  const [followingHandles, mutualHandles] = await Promise.all([
    graph.listFollowing(actor.handle),
    graph.listMutuals(actor.handle),
  ]);
  const [following, mutual] = await Promise.all([
    Promise.all(followingHandles.map((handle) => profiles.getByHandle(handle))),
    Promise.all(mutualHandles.map((handle) => profiles.getByHandle(handle))),
  ]);
  return {
    followingProfileIds: new Set(following.flatMap((profile) => profile ? [profile.id] : [])),
    mutualProfileIds: new Set(mutual.flatMap((profile) => profile ? [profile.id] : [])),
    blockedProfileIds: socialMemoryBlockedProfiles(actor.profileId),
    mutedProfileIds: socialMemoryMutedProfiles(actor.profileId),
  };
}

/** The Across-town tag filter: no tag admits every post. */
function tagAllows(post: Pick<SocialPost, "hashtags">, tag: string | null | undefined): boolean {
  return !tag || post.hashtags.includes(tag);
}

/** The author read's rule, in one place for both backends. */
function authorAllows(
  post: SocialPost,
  viewer: SocialPostActor,
  authorProfileId: string,
  relationship: "self" | "mutual" | "not_mutual" | "blocked",
): boolean {
  if (post.authorProfileId !== authorProfileId || post.status !== "visible") return false;
  if (relationship === "self") return post.authorProfileId === viewer.profileId;
  if (relationship === "blocked") return false;
  if (post.moderationState !== "approved" || post.nameHidden) return false;
  if (post.visibility === "public") return true;
  return post.visibility === "friends" && relationship === "mutual";
}

function feedAllows(
  post: SocialPost,
  viewer: SocialPostActor,
  relationships: SocialPostRelationships,
  lane: SocialPostFeedLane,
  area: string | null,
  tag?: string | null,
): boolean {
  if (!canRead(post, viewer, relationships)) return false;
  if (!matchesSocialPostFeedSelection(post, lane, area, tag)) return false;
  if (relationships.mutedProfileIds?.has(post.authorProfileId)) return false;
  if (lane !== "following") return true;
  if (!relationships.followingProfileIds.has(post.authorProfileId)) return false;
  return post.visibility === "public" ||
    (post.visibility === "friends" && relationships.mutualProfileIds.has(post.authorProfileId));
}

/**
 * NOBODY: the reader of the signed-out London lane. They match no author,
 * follow nobody, are nobody's mutual and block or mute nobody, so every lane
 * rule read for them is the public rule and nothing else. The durable read
 * passes SQL null for the same reader, which `social_post_readable` answers
 * with visible, approved, public posts only.
 */
const SIGNED_OUT_READER: SocialPostActor = Object.freeze({ accountId: "", profileId: "", handle: "" });

function noRelationships(): SocialPostRelationships {
  return { followingProfileIds: new Set(), mutualProfileIds: new Set() };
}

/** The scope the London lane's cursors are signed under; never a profile id. */
const LONDON_LANE_CURSOR_SCOPE = "signed-out:london";

/**
 * THE LONDON LANE'S RULE, in one place for both backends and the photo door.
 *
 *   1. The Across-town rule read for nobody (`feedAllows`): visible, approved
 *      by moderation, public. A hidden or removed post, one still in review,
 *      and every friends-only or private post stay out.
 *   2. London: an area tag from London's patches (`isLondonLaneArea`).
 *   3. The author's ACCOUNT is public (`lib/accountVisibility.ts`). An account
 *      the store cannot find answers absent and stays out: an account that
 *      chose private is not shown to strangers, even by a public post.
 *   4. The author is still here: a withdrawn author leaves every public read
 *      (`withdrawnHandles`), checked by the REAL handle, so a hidden-name post
 *      is checked too.
 *
 * It keeps the posts in the order given and asks the profile store once.
 */
async function keepLondonLane(posts: readonly SocialPost[]): Promise<SocialPost[]> {
  const london = posts.filter((post) =>
    feedAllows(post, SIGNED_OUT_READER, noRelationships(), "discover", null) && isLondonLaneArea(post.area));
  if (london.length === 0) return [];
  const visibilities = await profileStore().getAccountVisibilitiesByIds(
    [...new Set(london.map((post) => post.authorProfileId))],
  );
  const open = london.filter((post) => visibilities.get(post.authorProfileId) === "public");
  if (open.length === 0) return [];
  const withdrawn = await withdrawnHandles(open.map((post) => post.authorHandle));
  return withdrawn.size === 0
    ? open
    : open.filter((post) => !withdrawn.has(normalizeHandle(post.authorHandle)));
}

/** A London lane post as nobody reads it: no pub, owned by nobody. */
function signedOutPost(post: SocialPost): SocialPostDTO {
  return socialPostDTO(post, { exactVenue: false, viewerProfileId: null });
}

function contentActuallyChanged(current: SocialPost, next: SocialPostFields): boolean {
  return current.kind !== next.kind ||
    current.body !== next.body ||
    current.hashtags.length !== next.hashtags.length ||
    current.hashtags.some((tag, index) => tag !== next.hashtags[index]) ||
    current.photo?.mediaId !== next.photo?.mediaId ||
    current.photo?.altText !== next.photo?.altText;
}

function mergedEditFields(
  current: SocialPost,
  changes: Partial<SocialPostFields>,
  options: SocialPostEditOptions | undefined,
): SocialPostFields {
  const merged: SocialPostFields = {
    kind: changes.kind ?? current.kind,
    visibility: changes.visibility ?? current.visibility,
    body: changes.body ?? current.body,
    area: "area" in changes ? changes.area ?? null : current.area,
    venueId: "venueId" in changes ? changes.venueId ?? null : current.venueId,
    hashtags: changes.hashtags ?? current.hashtags,
    commentPolicy: changes.commentPolicy ?? current.commentPolicy,
    // Chosen once, at posting. An edit can neither hide nor reveal the name.
    nameHidden: current.nameHidden,
    photo: "photo" in changes
      ? changes.photo ?? null
      : options?.existingPhotoAltText && current.photo
        ? { ...current.photo, altText: options.existingPhotoAltText }
        : current.photo,
  };
  if (options?.existingPhotoAltText && !current.photo) throw new SocialPostStoreError("INVALID_POST", "That post has no photo description to edit.");
  if (!merged.body && !merged.photo && !current.hasVideo) throw new SocialPostStoreError("INVALID_POST", "Add some words or a photo.");
  if (current.hasVideo && merged.photo) throw new SocialPostStoreError("INVALID_POST", "Choose photos or one video.");
  if (merged.kind === "feature_request" && !merged.body) throw new SocialPostStoreError("INVALID_POST", "Add words to a feature request.");
  const hiddenNameRefusal = hiddenNamePostRefusal(merged);
  if (hiddenNameRefusal) throw new SocialPostStoreError("INVALID_POST", hiddenNameRefusal);
  if (merged.nameHidden && (options?.tagHandles?.length ?? 0) > 0) {
    throw new SocialPostStoreError("INVALID_POST", HIDDEN_NAME_NO_TAGS_MESSAGE);
  }
  return merged;
}

const HIDDEN_NAME_UNAVAILABLE_MESSAGE =
  "Posting with your name hidden is not ready yet. Nothing was posted.";

/** PostgREST's "no such function" (PGRST202) or PostgreSQL's 42883. */
function isMissingHiddenNameDoor(error: { code?: string; message?: string }): boolean {
  return error.code === "PGRST202" || error.code === "42883" ||
    /create_social_post_hidden_name/i.test(error.message ?? "");
}

/**
 * Before 0191 is applied there is no hidden-name door. Refusing is the whole
 * point: falling back to the named door would publish the post under a name.
 */
function hiddenNameCreateError(fields: SocialPostFields, error: { code?: string; message?: string }): unknown {
  return fields.nameHidden && isMissingHiddenNameDoor(error)
    ? new SocialPostStoreError("HIDDEN_NAME_UNAVAILABLE", HIDDEN_NAME_UNAVAILABLE_MESSAGE)
    : error;
}

/**
 * Which create door a post goes through. A hidden-name post has its own
 * (migration 0191), which stamps the choice in the same transaction as the
 * insert. It is keyed, so a retry can never post the same words twice, once
 * named and once not.
 */
function createPostRpc(
  fields: SocialPostFields,
  tagHandles: readonly string[] | undefined,
  idempotent: boolean,
): "create_social_post_hidden_name" | "create_social_post_idempotent" | "create_social_post" {
  refuseHiddenNameTags(fields, tagHandles);
  if (!fields.nameHidden) return idempotent ? "create_social_post_idempotent" : "create_social_post";
  if (!idempotent) throw new SocialPostStoreError("INVALID_POST", "Post request key is not valid.");
  return "create_social_post_hidden_name";
}

/**
 * Refuse photo tags on a hidden-name post. The tagged person's inbox shows the
 * author's handle, so a tag would undo the choice.
 */
function refuseHiddenNameTags(fields: SocialPostFields, tagHandles: readonly string[] | undefined): void {
  if (fields.nameHidden && (tagHandles?.length ?? 0) > 0) {
    throw new SocialPostStoreError("INVALID_POST", HIDDEN_NAME_NO_TAGS_MESSAGE);
  }
}

/**
 * A withdrawn author's posts leave every public read. For a named post the
 * route checks that by handle (`enrichSocialPostAuthors`); a hidden-name post
 * reaches the route with no handle, so the store, which still knows the
 * author, checks it here before the name comes off.
 */
async function dropWithdrawnHiddenNamePosts(posts: SocialPost[], viewer: SocialPostActor): Promise<SocialPost[]> {
  const hidden = posts.filter((post) => post.nameHidden && post.authorProfileId !== viewer.profileId);
  if (hidden.length === 0) return posts;
  const withdrawn = await withdrawnHandles(hidden.map((post) => post.authorHandle));
  if (withdrawn.size === 0) return posts;
  return posts.filter((post) =>
    !post.nameHidden || post.authorProfileId === viewer.profileId ||
    !withdrawn.has(normalizeHandle(post.authorHandle)));
}

function makePage(
  rows: SocialPost[],
  viewer: SocialPostActor,
  input: SocialPostFeedInput,
  relationships: SocialPostRelationships,
): SocialPostPage {
  const limit = resolvedLimit(input.limit);
  const area = input.area ?? null;
  if (input.lane === "nearby" && !area) {
    throw new SocialPostStoreError("INVALID_CURSOR", "Choose an area for nearby posts.");
  }
  const cursor = decodeCursor(input.cursor, viewer.profileId, input.lane, area);
  const matches = rows
    .filter((post) => feedAllows(post, viewer, relationships, input.lane, area, input.tag))
    .filter((post) => isBefore(post, cursor))
    .sort(compareSocialPostPositions);
  const pageRows = matches.slice(0, limit);
  const hasMore = matches.length > limit;
  const last = pageRows.at(-1);
  return {
    posts: pageRows.map((post) => projectedPost(post, viewer, relationships)),
    scannedThrough: last ? { createdAt: last.createdAt, id: last.id } : null,
    nextCursor: hasMore && last
      ? encodeCursor({
          v: 1,
          lane: input.lane,
          area,
          createdAt: last.createdAt,
          id: last.id,
        }, viewer.profileId)
      : null,
  };
}

type MemoryJob = {
  postId: string;
  revision: number;
  mediaId: string | null;
  objectKey: string | null;
  nextAttemptAt: number;
  attempts: number;
};

export function createMemorySocialPostStore(options: {
  now?: () => Date;
  relationships?: RelationshipResolver;
} = {}): SocialPostStore {
  const rows = new Map<string, SocialPost>();
  const jobs = new Map<string, MemoryJob>();
  const removeRequests = new Map<string, string>();
  const videoRequests = new Map<string, { postId: string; digest: string }>();
  const featureUpdates = new Map<string, SocialPostFeatureRequest>();
  const now = options.now ?? (() => new Date());
  const relationships = options.relationships ?? defaultRelationships;

  return {
    async create(actor, fields, createOptions = {}) {
      refuseHiddenNameTags(fields, createOptions.tagHandles);
      const { video, idempotencyKey, requestDigest } = createOptions;
      const requestKey = `${actor.profileId}:${idempotencyKey}`;
      if (video) {
        const prior = videoRequests.get(requestKey);
        const post = prior ? rows.get(prior.postId) : null;
        if (prior && prior.digest !== requestDigest) throw new SocialPostStoreError("IDEMPOTENCY_CONFLICT", "That post request key was already used for different content.");
        if (post) return socialPostDTO(post, { exactVenue: true, viewerProfileId: actor.profileId });
      }
      const timestamp = now().toISOString();
      const post: SocialPost = {
        id: randomUUID(),
        authorProfileId: actor.profileId,
        authorHandle: actor.handle,
        ...fields,
        ...(video ? { hasVideo: true } : {}),
        status: "visible",
        moderationState: "pending",
        featureRequest: fields.kind === "feature_request"
          ? { status: "submitted", staffResponse: null }
          : null,
        revision: 0,
        mutationVersion: 0,
        editedAt: null,
        moderatedAt: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      if (video) {
        const receiver = memoryVideoUploadReceiver();
        if (!receiver || !requestDigest) throw new SocialPostVideoError("VIDEO_UNAVAILABLE", "Video upload is unavailable right now.");
        // The memory binding claims the upload synchronously before its promise resolves.
        await receiver.attach(actor, post.id, video.uploadId, video.sourceBytes, video.durationSeconds);
        videoRequests.set(requestKey, { postId: post.id, digest: requestDigest });
      }
      rows.set(post.id, post);
      jobs.set(post.id, {
        postId: post.id,
        revision: 0,
        mediaId: fields.photo?.mediaId ?? null,
        objectKey: createOptions.media?.objectKey ?? null,
        nextAttemptAt: 0,
        attempts: 0,
      });
      return socialPostDTO(post, { exactVenue: true, viewerProfileId: actor.profileId });
    },
    async edit(id, actor, expectedMutationVersion, changes, moderationSensitive, editOptions) {
      const current = rows.get(id);
      if (!current || current.status !== "visible") throw new SocialPostStoreError("NOT_FOUND", "Post not found.");
      if (current.authorProfileId !== actor.profileId) throw new SocialPostStoreError("FORBIDDEN", "That post is not yours.");
      if (current.mutationVersion !== expectedMutationVersion) {
        throw new SocialPostStoreError("EDIT_CONFLICT", "This post changed before your edit was saved. Reload it and try again.");
      }
      const mergedFields = mergedEditFields(current, changes, editOptions);
      const anyChange = contentActuallyChanged(current, mergedFields) ||
        current.visibility !== mergedFields.visibility ||
        current.area !== mergedFields.area || current.venueId !== mergedFields.venueId ||
        current.commentPolicy !== mergedFields.commentPolicy;
      if (!anyChange) return socialPostDTO(current, { exactVenue: true, viewerProfileId: actor.profileId });
      const actualContentChange = moderationSensitive && contentActuallyChanged(current, mergedFields);
      const timestamp = now().toISOString();
      const post: SocialPost = {
        ...current,
        ...mergedFields,
        featureRequest: mergedFields.kind === "feature_request" ? featureRequestFromLatestUpdate(featureUpdates.get(id)) : null,
        revision: actualContentChange ? current.revision + 1 : current.revision,
        mutationVersion: current.mutationVersion + 1,
        editedAt: actualContentChange ? timestamp : current.editedAt,
        moderationState: actualContentChange ? "pending" : current.moderationState,
        moderatedAt: actualContentChange ? null : current.moderatedAt,
        updatedAt: timestamp,
      };
      rows.set(id, post);
      if (actualContentChange) {
        jobs.set(id, {
          postId: id,
          revision: post.revision,
          mediaId: post.photo?.mediaId ?? null,
          objectKey: null,
          nextAttemptAt: 0,
          attempts: 0,
        });
      }
      return socialPostDTO(post, { exactVenue: true, viewerProfileId: actor.profileId });
    },
    async remove(id, actor, expectedMutationVersion, idempotencyKey) {
      const requestKey = `${actor.profileId}:${idempotencyKey}`;
      const priorPostId = removeRequests.get(requestKey);
      if (priorPostId) {
        if (priorPostId === id) return true;
        throw new SocialPostStoreError("IDEMPOTENCY_CONFLICT", "That removal key belongs to another post.");
      }
      const post = rows.get(id);
      if (!post) return false;
      if (post.authorProfileId !== actor.profileId) throw new SocialPostStoreError("FORBIDDEN", "That post is not yours.");
      if (post.status === "removed") return false;
      if (post.mutationVersion !== expectedMutationVersion) return false;
      rows.set(id, { ...post, status: "removed", mutationVersion: post.mutationVersion + 1, updatedAt: now().toISOString() });
      jobs.delete(id);
      removeRequests.set(requestKey, id);
      return true;
    },
    async read(id, viewer) {
      const post = rows.get(id);
      if (!post) return null;
      const graph = await relationships(viewer);
      if (!canRead(post, viewer, graph)) return null;
      if ((await dropWithdrawnHiddenNamePosts([post], viewer)).length === 0) return null;
      return projectedPost(post, viewer, graph);
    },
    async readOwned(id, owner) {
      const post = rows.get(id);
      return post?.status === "visible" && post.authorProfileId === owner.profileId
        ? socialPostDTO(post, { exactVenue: true, viewerProfileId: owner.profileId })
        : null;
    },
    async listOwned(owner, limit) {
      return [...rows.values()]
        .filter((post) => post.authorProfileId === owner.profileId && post.status !== "removed")
        .sort(compareSocialPostPositions)
        .slice(0, limit)
        .map((post) => socialPostDTO(post, { exactVenue: true, viewerProfileId: owner.profileId }));
    },
    async readServerProjection(id, viewer) {
      const post = rows.get(id);
      if (!post) return null;
      const graph = await relationships(viewer);
      return canRead(post, viewer, graph) ? serverProjection(post) : null;
    },
    async feed(viewer, input) {
      const graph = await relationships(viewer);
      return makePage(await dropWithdrawnHiddenNamePosts([...rows.values()], viewer), viewer, input, graph);
    },
    async authorFeed(viewer, author, input) {
      const limit = resolvedLimit(input.limit);
      const cursor = decodeCursor(input.cursor, viewer.profileId, "author", author.profileId);
      const graph = await relationships(viewer);
      const relationship = viewer.profileId === author.profileId ? "self"
        : graph.blockedProfileIds?.has(author.profileId) ? "blocked"
          : graph.mutualProfileIds.has(author.profileId) ? "mutual" : "not_mutual";
      const matches = [...rows.values()]
        .filter((post) => authorAllows(post, viewer, author.profileId, relationship))
        .filter((post) => isBefore(post, cursor))
        .sort(compareSocialPostPositions);
      const pageRows = matches.slice(0, limit);
      const last = pageRows.at(-1);
      return {
        posts: pageRows.map((post) => projectedPost(post, viewer, graph)),
        nextCursor: matches.length > limit && last
          ? encodeCursor({ v: 1, lane: "author", area: author.profileId, createdAt: last.createdAt, id: last.id }, viewer.profileId)
          : null,
      };
    },
    async londonLane(input) {
      const limit = resolvedLimit(input.limit);
      const cursor = decodeCursor(input.cursor, LONDON_LANE_CURSOR_SCOPE, "london", null);
      const matches = (await keepLondonLane([...rows.values()].filter((post) => isBefore(post, cursor))))
        .sort(compareSocialPostPositions);
      const pageRows = matches.slice(0, limit);
      const last = pageRows.at(-1);
      return {
        posts: pageRows.map(signedOutPost),
        nextCursor: matches.length > limit && last
          ? encodeCursor({ v: 1, lane: "london", area: null, createdAt: last.createdAt, id: last.id }, LONDON_LANE_CURSOR_SCOPE)
          : null,
      };
    },
    async londonLaneHasPhoto(mediaId) {
      const holders = [...rows.values()].filter((post) => post.photo?.mediaId === mediaId);
      return holders.length > 0 && (await keepLondonLane(holders)).length > 0;
    },
    async applyFeatureRequestUpdate(id, status, staffResponse) {
      const post = rows.get(id);
      if (!post || post.status !== "visible" || post.kind !== "feature_request") {
        throw new SocialPostStoreError("NOT_FOUND", "Feature request not found.");
      }
      featureUpdates.set(id, { status, staffResponse });
      rows.set(id, {
        ...post,
        featureRequest: featureRequestFromLatestUpdate(featureUpdates.get(id)),
        updatedAt: now().toISOString(),
      });
    },
    async processModerationQueue(adapter, limit = 20) {
      const result: SocialPostModerationResult = {
        processed: 0,
        approved: 0,
        needsReview: 0,
        retried: 0,
        terminalErrors: 0,
      };
      const currentTime = now().getTime();
      const pending = [...jobs.values()]
        .filter((job) => job.nextAttemptAt <= currentTime)
        .slice(0, Math.min(Math.max(limit, 1), 50));
      await Promise.all(pending.map(async (job) => {
        const post = rows.get(job.postId);
        if (!post || post.status !== "visible" || post.moderationState !== "pending") {
          jobs.delete(job.postId);
          return;
        }
        result.processed += 1;
        try {
          const moderation = await adapter.moderate({
            postId: post.id,
            text: socialPostModerationClaim(post),
            ...(job.objectKey ? { imageUrl: job.objectKey } : {}),
          });
          const currentPost = rows.get(post.id);
          const currentJob = jobs.get(post.id);
          if (
            !currentPost || !currentJob || currentPost.revision !== job.revision ||
            currentJob.revision !== job.revision || currentPost.moderationState !== "pending"
          ) return;
          rows.set(post.id, {
            ...currentPost,
            moderationState: moderation.decision,
            moderatedAt: now().toISOString(),
          });
          jobs.delete(post.id);
          if (moderation.decision === "approved") result.approved += 1;
          else result.needsReview += 1;
        } catch (error) {
          const currentJob = jobs.get(post.id);
          if (!currentJob || currentJob.revision !== job.revision) return;
          const attempts = job.attempts + 1;
          const retryable = moderationJobShouldRetry(error, attempts);
          jobs.set(post.id, {
            ...currentJob,
            attempts,
            nextAttemptAt: retryable
              ? currentTime + moderationRetryBackoffMs(attempts)
              : Number.POSITIVE_INFINITY,
          });
          if (retryable) result.retried += 1;
          else result.terminalErrors += 1;
        }
      }));
      return result;
    },
    async requeueTerminalModeration(limit = 20) {
      const boundedLimit = Math.min(Math.max(limit, 1), 50);
      let requeued = 0;
      for (const job of jobs.values()) {
        if (requeued >= boundedLimit) break;
        const post = rows.get(job.postId);
        if (job.nextAttemptAt !== Number.POSITIVE_INFINITY || post?.moderationState !== "pending") continue;
        jobs.set(job.postId, {
          ...job,
          attempts: 0,
          nextAttemptAt: now().getTime(),
        });
        requeued += 1;
      }
      return requeued;
    },
    async inspectModerationBacklog(nowMs) {
      const current = typeof nowMs === "number" ? nowMs : now().getTime();
      let pending = 0;
      let strandedTerminal = 0;
      let oldestCreatedAt: number | null = null;
      for (const job of jobs.values()) {
        const post = rows.get(job.postId);
        if (!post || post.status !== "visible" || post.moderationState !== "pending") continue;
        pending += 1;
        if (job.nextAttemptAt === Number.POSITIVE_INFINITY) strandedTerminal += 1;
        const created = Date.parse(post.createdAt);
        if (Number.isFinite(created)) {
          oldestCreatedAt =
            oldestCreatedAt == null ? created : Math.min(oldestCreatedAt, created);
        }
      }
      return {
        pending,
        strandedTerminal,
        oldestPendingAgeMs:
          oldestCreatedAt == null ? null : Math.max(0, current - oldestCreatedAt),
      };
    },
  };
}

const memorySocialPostStore = createMemorySocialPostStore();

async function durableOrMemory<T>(operation: () => Promise<T>, fallback: () => Promise<T>, write: boolean): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!isMissingTableSchema(error, ["social_posts", "social_post_moderation_jobs"])) throw error;
    if (requiresSupabaseStore()) throw error;
    if (!write) return fallback();
    return onMissingDurableWrite({
      storeTag: "social-posts",
      migrationHint: "apply migration 0072",
      fallback,
    });
  }
}

/** How many lane pages a narrowed read scans before it hands back a cursor. */
const TAG_SCAN_PAGES = 4;
const TAG_SCAN_PAGE_SIZE = 51;

type DiscoverScan = {
  matched: SocialPost[];
  /** The last row the lane READ, where the next page starts. */
  before: { createdAt: string; id: string } | null;
  exhausted: boolean;
};

/**
 * THE ACROSS-TOWN LANE, NARROWED. The lane's own read (`read_social_post_feed`)
 * decides who may see what, for `readerProfileId` or, given null, for nobody;
 * `keep` only narrows what it returns. It scans at most TAG_SCAN_PAGES pages of
 * the lane per request, so a rare match costs a bounded read, and the cursor is
 * always a row the lane really read, so the next page neither skips nor
 * repeats. One scan serves the tag filter and the signed-out London lane.
 */
async function scanDiscoverLane(
  readerProfileId: string | null,
  keep: (rows: SocialPost[]) => SocialPost[] | Promise<SocialPost[]>,
  cursor: Cursor | null,
  limit: number,
): Promise<DiscoverScan> {
  const matched: SocialPost[] = [];
  let before = cursor ? { createdAt: cursor.createdAt, id: cursor.id } : null;
  let exhausted = false;
  for (let page = 0; page < TAG_SCAN_PAGES && matched.length < limit; page += 1) {
    const { data, error } = await requireSupabaseAdmin().rpc("read_social_post_feed", {
      p_viewer_profile_id: readerProfileId,
      p_lane: "discover",
      p_area_slug: null,
      p_before_created_at: before?.createdAt ?? null,
      p_before_id: before?.id ?? null,
      p_limit: TAG_SCAN_PAGE_SIZE,
    });
    if (error) throw error;
    const rows: SocialPost[] = (data ?? []).map(socialPostFromRow);
    const kept = new Set((await keep(rows)).map((post) => post.id));
    for (const post of rows) {
      before = { createdAt: post.createdAt, id: post.id };
      if (kept.has(post.id)) matched.push(post);
      if (matched.length === limit) break;
    }
    if (rows.length < TAG_SCAN_PAGE_SIZE && matched.length < limit) {
      exhausted = true;
      break;
    }
  }
  return { matched, before, exhausted };
}

/** THE ACROSS-TOWN LANE, FILTERED TO ONE TAG, for a signed-in reader. */
async function taggedDiscoverPage(
  viewer: SocialPostActor,
  tag: string,
  cursor: Cursor | null,
  limit: number,
): Promise<SocialPostPage> {
  const { matched, before, exhausted } = await scanDiscoverLane(
    viewer.profileId,
    (rows) => rows.filter((post) => tagAllows(post, tag)),
    cursor,
    limit,
  );
  const shown = await dropWithdrawnHiddenNamePosts(matched, viewer);
  return {
    posts: shown.map((post) => socialPostDTO(post, {
      exactVenue: Boolean(post.venueId),
      viewerProfileId: viewer.profileId,
    })),
    scannedThrough: before,
    nextCursor: !exhausted && before
      ? encodeCursor({ v: 1, lane: "discover", area: null, createdAt: before.createdAt, id: before.id }, viewer.profileId)
      : null,
  };
}

export const supabaseSocialPostStore: SocialPostStore = {
  async create(actor, fields, createOptions = {}) {
    return durableOrMemory(async () => {
      const video = createOptions.video;
      if (video) {
        const { data, error } = await requireSupabaseAdmin().rpc("create_social_short_video_post", {
          p_author_profile_id: actor.profileId,
          p_author_handle: actor.handle,
          p_kind: fields.kind,
          p_visibility: fields.visibility,
          p_body: fields.body,
          p_area_slug: fields.area,
          p_venue_id: fields.venueId,
          p_hashtags: fields.hashtags,
          p_comment_policy: fields.commentPolicy,
          p_name_hidden: fields.nameHidden,
          p_idempotency_key: createOptions.idempotencyKey ?? null,
          p_request_digest: createOptions.requestDigest ?? null,
          p_upload_id: video.uploadId,
          p_source_bytes: video.sourceBytes,
          p_clip_bytes: video.byteSize,
          p_duration_seconds: video.durationSeconds,
        });
        if (error?.message.includes("idempotency conflict")) throw new SocialPostStoreError("IDEMPOTENCY_CONFLICT", "That post request key was already used for different content.");
        if (error?.message.includes("Social video upload not found")) throw new SocialPostVideoError("VIDEO_NOT_FOUND", "That video upload has expired. Choose it again.");
        if (error?.message.includes("invalid Social video")) throw new SocialPostVideoError("INVALID_VIDEO", "That video could not be used.");
        if (error || !data?.[0]) throw new SocialPostVideoError("VIDEO_UNAVAILABLE", "Video upload is unavailable right now.");
        return socialPostDTO(socialPostFromRow(data[0]), { exactVenue: true, viewerProfileId: actor.profileId });
      }
      const media = createOptions.media;
      const idempotent = Boolean(createOptions.idempotencyKey && createOptions.requestDigest);
      const replayExistingMedia = Boolean(
        createOptions.replayExistingMedia && idempotent && fields.photo && !media,
      );
      if (fields.photo && !replayExistingMedia && (!media || media.mediaId !== fields.photo.mediaId)) {
        throw new SocialPostStoreError("INVALID_POST", "Photo ownership is not valid.");
      }
      if (!fields.photo && media) throw new SocialPostStoreError("INVALID_POST", "Photo ownership is not valid.");
      if (createOptions.replayExistingMedia && !replayExistingMedia) {
        throw new SocialPostStoreError("INVALID_POST", "Photo ownership is not valid.");
      }
      const { data, error } = await requireSupabaseAdmin().rpc(createPostRpc(fields, createOptions.tagHandles, idempotent), {
        p_author_profile_id: actor.profileId,
        p_author_handle: actor.handle,
        p_kind: fields.kind,
        p_visibility: fields.visibility,
        p_body: fields.body,
        p_area_slug: fields.area,
        p_venue_id: fields.venueId,
        p_hashtags: fields.hashtags,
        p_comment_policy: fields.commentPolicy,
        p_media_id: media?.mediaId ?? null,
        p_object_key: media?.objectKey ?? null,
        p_sha256: media?.sha256 ?? null,
        p_width: media?.width ?? null,
        p_height: media?.height ?? null,
        p_byte_size: media?.byteSize ?? null,
        p_photo_alt_text: fields.photo?.altText ?? null,
        p_tag_handles: createOptions.tagHandles ?? [],
        ...(idempotent ? { p_idempotency_key: createOptions.idempotencyKey, p_request_digest: createOptions.requestDigest } : {}),
      });
      if (error) {
        if (/idempotency conflict/i.test(error.message)) throw new SocialPostStoreError("IDEMPOTENCY_CONFLICT", "That post request key was already used for different content.");
        throw hiddenNameCreateError(fields, error);
      }
      const created = (data ?? [])[0];
      if (!created) throw new Error("Social post was not created.");
      return socialPostDTO(socialPostFromRow(created), { exactVenue: true, viewerProfileId: actor.profileId });
    }, () => memorySocialPostStore.create(actor, fields, createOptions), true);
  },
  async edit(id, actor, expectedMutationVersion, changes, moderationSensitive, options) {
    return durableOrMemory(async () => {
      const { data: currentData, error: currentError } = await requireSupabaseAdmin()
        .from("social_posts")
        .select("*")
        .eq("id", id)
        .eq("author_profile_id", actor.profileId)
        .eq("status", "visible")
        .maybeSingle();
      if (currentError) throw currentError;
      if (!currentData) throw new SocialPostStoreError("NOT_FOUND", "Post not found.");
      const current = socialPostFromRow(currentData);
      const merged = mergedEditFields(current, changes, options);
      if (current.mutationVersion !== expectedMutationVersion) {
        throw new SocialPostStoreError("EDIT_CONFLICT", "This post changed before your edit was saved. Reload it and try again.");
      }
      const actualContentChange = moderationSensitive && contentActuallyChanged(current, merged);
      const media = options?.media;
      const { data, error } = await requireSupabaseAdmin().rpc(media ? "edit_social_post_with_media" : "edit_social_post", {
        p_post_id: id,
        p_author_profile_id: actor.profileId,
        p_expected_mutation_version: expectedMutationVersion,
        p_kind: merged.kind,
        p_visibility: merged.visibility,
        p_body: merged.body,
        p_area_slug: merged.area,
        p_venue_id: merged.venueId,
        p_hashtags: merged.hashtags,
        p_comment_policy: merged.commentPolicy,
        p_photo_media_id: merged.photo?.mediaId ?? null,
        p_photo_alt_text: merged.photo?.altText ?? null,
        p_content_changed: actualContentChange,
        ...(media ? {
          p_object_key: media.objectKey, p_sha256: media.sha256, p_width: media.width,
          p_height: media.height, p_byte_size: media.byteSize,
          p_tag_handles: options?.tagHandles ?? [],
        } : {}),
      });
      if (error) {
        if (/edit conflict/i.test(error.message)) {
          throw new SocialPostStoreError("EDIT_CONFLICT", "This post changed before your edit was saved. Reload it and try again.");
        }
        throw error;
      }
      const updated = (data ?? [])[0];
      if (!updated) {
        throw new SocialPostStoreError(
          "EDIT_CONFLICT",
          "This post changed before your edit was saved. Reload it and try again.",
        );
      }
      return socialPostDTO(socialPostFromRow(updated), { exactVenue: true, viewerProfileId: actor.profileId });
    }, () => memorySocialPostStore.edit(id, actor, expectedMutationVersion, changes, moderationSensitive, options), true);
  },
  async remove(id, actor, expectedMutationVersion, idempotencyKey) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("remove_social_post_idempotent", {
        p_post_id: id, p_author_profile_id: actor.profileId, p_expected_mutation_version: expectedMutationVersion,
        p_idempotency_key: idempotencyKey,
      });
      if (error) {
        if (/idempotency conflict/i.test(error.message)) {
          throw new SocialPostStoreError("IDEMPOTENCY_CONFLICT", "That removal key belongs to another post.");
        }
        throw error;
      }
      return data === true;
    }, () => memorySocialPostStore.remove(id, actor, expectedMutationVersion, idempotencyKey), true);
  },
  async applyFeatureRequestUpdate(id, status, staffResponse) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin()
        .from("social_posts")
        .update({
          feature_status: status,
          feature_staff_response: staffResponse,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .eq("kind", "feature_request")
        .eq("status", "visible")
        .select("id");
      if (error) throw error;
      if ((data ?? []).length !== 1) {
        throw new SocialPostStoreError("NOT_FOUND", "Feature request not found.");
      }
    }, () => memorySocialPostStore.applyFeatureRequestUpdate(id, status, staffResponse), true);
  },
  async read(id, viewer) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("read_social_post", {
        p_post_id: id,
        p_viewer_profile_id: viewer.profileId,
      });
      if (error) throw error;
      const row = (data ?? [])[0];
      if (!row) return null;
      const post = socialPostFromRow(row);
      if ((await dropWithdrawnHiddenNamePosts([post], viewer)).length === 0) return null;
      return socialPostDTO(post, { exactVenue: Boolean(post.venueId), viewerProfileId: viewer.profileId });
    }, () => memorySocialPostStore.read(id, viewer), false);
  },
  async readOwned(id, owner) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("read_social_post_outbox_item", {
        p_post_id: id,
        p_owner: owner.profileId,
      });
      if (error) throw error;
      const row = (data ?? [])[0];
      if (!row) return null;
      return socialPostDTO(socialPostFromRow(row), {
        exactVenue: true,
        viewerProfileId: owner.profileId,
      });
    }, () => memorySocialPostStore.readOwned(id, owner), false);
  },
  async listOwned(owner, limit) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin()
        .from("social_posts")
        .select("*")
        .eq("author_profile_id", owner.profileId)
        .neq("status", "removed")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data ?? []).map((row) =>
        socialPostDTO(socialPostFromRow(row), { exactVenue: true, viewerProfileId: owner.profileId }),
      );
    }, () => memorySocialPostStore.listOwned(owner, limit), false);
  },
  async readServerProjection(id, viewer) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("read_social_post", {
        p_post_id: id,
        p_viewer_profile_id: viewer.profileId,
      });
      if (error) throw error;
      const row = (data ?? [])[0];
      return row ? socialPostServerProjectionFromRow(row) : null;
    }, () => memorySocialPostStore.readServerProjection(id, viewer), false);
  },
  async feed(viewer, input) {
    const limit = resolvedLimit(input.limit);
    const area = input.area ?? null;
    if (input.lane === "nearby" && !area) throw new SocialPostStoreError("INVALID_CURSOR", "Choose an area for nearby posts.");
    const cursor = decodeCursor(input.cursor, viewer.profileId, input.lane, area);
    const tag = input.lane === "discover" ? input.tag ?? null : null;
    if (tag) {
      return durableOrMemory(
        () => taggedDiscoverPage(viewer, tag, cursor, limit),
        () => memorySocialPostStore.feed(viewer, input),
        false,
      );
    }
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("read_social_post_feed", {
        p_viewer_profile_id: viewer.profileId,
        p_lane: input.lane,
        p_area_slug: area,
        p_before_created_at: cursor?.createdAt ?? null,
        p_before_id: cursor?.id ?? null,
        p_limit: limit + 1,
      });
      if (error) throw error;
      const posts: SocialPost[] = (data ?? []).map(socialPostFromRow);
      const pageRows = posts.slice(0, limit);
      // The cursor is the last row the lane READ, so a dropped row never makes
      // the next page skip or repeat a post.
      const last = pageRows.at(-1);
      const shown = await dropWithdrawnHiddenNamePosts(pageRows, viewer);
      return {
        posts: shown.map((post) => socialPostDTO(post, {
          exactVenue: Boolean(post.venueId),
          viewerProfileId: viewer.profileId,
        })),
        scannedThrough: last ? { createdAt: last.createdAt, id: last.id } : null,
        nextCursor: posts.length > limit && last
          ? encodeCursor({ v: 1, lane: input.lane, area, createdAt: last.createdAt, id: last.id }, viewer.profileId)
          : null,
      };
    }, () => memorySocialPostStore.feed(viewer, input), false);
  },
  async authorFeed(viewer, author, input) {
    const limit = resolvedLimit(input.limit);
    const cursor = decodeCursor(input.cursor, viewer.profileId, "author", author.profileId);
    return durableOrMemory(async () => {
      const relationship = viewer.profileId === author.profileId
        ? "self"
        : await socialRelationshipBetweenProfiles(viewer.profileId, author.profileId);
      if (relationship === "unavailable") throw new Error("Social relationship is unavailable.");
      if (relationship === "blocked") return { posts: [], nextCursor: null };
      let query = requireSupabaseAdmin()
        .from("social_posts")
        .select("*")
        .eq("author_profile_id", author.profileId)
        .eq("status", "visible");
      if (relationship !== "self") {
        query = query
          .eq("moderation_state", "approved")
          .in("visibility", relationship === "mutual" ? ["public", "friends"] : ["public"]);
      }
      if (cursor) {
        query = query.or(
          `created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt.${cursor.id})`,
        );
      }
      const { data, error } = await query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit + 1);
      if (error) throw error;
      const posts: SocialPost[] = (data ?? []).map(socialPostFromRow);
      const pageRows = posts.slice(0, limit);
      // The cursor is the last row READ, so a row the rule drops below (a
      // hidden-name post) never makes the next page skip or repeat.
      const last = pageRows.at(-1);
      return {
        posts: pageRows
          .filter((post) => authorAllows(post, viewer, author.profileId, relationship))
          .map((post) => socialPostDTO(post, {
            exactVenue: relationship === "self" || relationship === "mutual" ? Boolean(post.venueId) : false,
            viewerProfileId: viewer.profileId,
          })),
        nextCursor: posts.length > limit && last
          ? encodeCursor({ v: 1, lane: "author", area: author.profileId, createdAt: last.createdAt, id: last.id }, viewer.profileId)
          : null,
      };
    }, () => memorySocialPostStore.authorFeed(viewer, author, input), false);
  },
  async londonLane(input) {
    const limit = resolvedLimit(input.limit);
    const cursor = decodeCursor(input.cursor, LONDON_LANE_CURSOR_SCOPE, "london", null);
    return durableOrMemory(async () => {
      // The signed-in Across-town read, asked for NOBODY (SQL null), then the
      // London rule over what it returns.
      const { matched, before, exhausted } = await scanDiscoverLane(null, keepLondonLane, cursor, limit);
      return {
        posts: matched.map(signedOutPost),
        nextCursor: !exhausted && before
          ? encodeCursor({ v: 1, lane: "london", area: null, createdAt: before.createdAt, id: before.id }, LONDON_LANE_CURSOR_SCOPE)
          : null,
      };
    }, () => memorySocialPostStore.londonLane(input), false);
  },
  async londonLaneHasPhoto(mediaId) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin()
        .from("social_posts")
        .select("*")
        .eq("photo_media_id", mediaId)
        .eq("status", "visible")
        .limit(5);
      if (error) throw error;
      return (await keepLondonLane((data ?? []).map(socialPostFromRow))).length > 0;
    }, () => memorySocialPostStore.londonLaneHasPhoto(mediaId), false);
  },
  async processModerationQueue(adapter, limit = 20) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("claim_social_post_moderation_jobs", {
        p_limit: Math.min(Math.max(limit, 1), 50),
      });
      if (error) throw error;
      const result: SocialPostModerationResult = {
        processed: 0,
        approved: 0,
        needsReview: 0,
        retried: 0,
        terminalErrors: 0,
      };
      const settlements = await Promise.allSettled((data ?? []).map(async (value: unknown) => {
        const job = rowObject(value);
        const postId = String(job.post_id);
        const revision = Number(job.revision);
        const mediaId = typeof job.media_id === "string" ? job.media_id : null;
        const leaseToken = typeof job.lease_token === "string" ? job.lease_token : "";
        if (!leaseToken) throw new Error("Social post moderation lease is unavailable.");
        result.processed += 1;
        let moderation: Awaited<ReturnType<SocialPostModerationAdapter["moderate"]>>;
        try {
          const objectKey = typeof job.object_key === "string" ? job.object_key : null;
          const imageUrl = objectKey ? await signSocialPhotoObject(objectKey) : null;
          if (objectKey && !imageUrl) {
            throw new Error("Social photo could not be authorised for moderation.");
          }
          moderation = await adapter.moderate({
            postId,
            text: typeof job.moderation_claim === "string" ? job.moderation_claim : "",
            ...(imageUrl ? { imageUrl } : {}),
          });
        } catch (moderationError) {
          const attempts = Number(job.attempts ?? 1);
          const retryable = moderationJobShouldRetry(moderationError, attempts);
          const retryAt = new Date(Date.now() + moderationRetryBackoffMs(attempts)).toISOString();
          const completion = await requireSupabaseAdmin().rpc("complete_social_post_moderation_job", {
            p_post_id: postId,
            p_revision: revision,
            p_media_id: mediaId,
            p_lease_token: leaseToken,
            p_decision: null,
            p_error_code: moderationError instanceof Error ? moderationError.name.slice(0, 80) : "provider_error",
            p_retry_at: retryable ? retryAt : null,
          });
          if (completion.error) throw completion.error;
          if (completion.data !== true) return;
          if (retryable) result.retried += 1;
          else result.terminalErrors += 1;
          return;
        }
        const completion = await requireSupabaseAdmin().rpc("complete_social_post_moderation_job", {
          p_post_id: postId,
          p_revision: revision,
          p_media_id: mediaId,
          p_lease_token: leaseToken,
          p_decision: moderation.decision,
          p_error_code: null,
          p_retry_at: null,
        });
        if (completion.error) throw completion.error;
        if (completion.data !== true) return;
        if (moderation.decision === "approved") result.approved += 1;
        else result.needsReview += 1;
      }));
      const failedItems = settlements.filter((settlement) => settlement.status === "rejected");
      if (failedItems.length > 0) {
        throw new Error(`${failedItems.length} Social post moderation item(s) could not persist.`);
      }
      return result;
    }, () => memorySocialPostStore.processModerationQueue(adapter, limit), true);
  },
  async requeueTerminalModeration(limit = 20) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc(
        "requeue_social_post_moderation_errors",
        { p_limit: Math.min(Math.max(limit, 1), 50) },
      );
      if (error) throw error;
      return Number(data ?? 0);
    }, () => memorySocialPostStore.requeueTerminalModeration(limit), true);
  },
  async inspectModerationBacklog(nowMs) {
    return durableOrMemory(async () => {
      const current = typeof nowMs === "number" ? nowMs : Date.now();
      const { data, error } = await requireSupabaseAdmin()
        .from("social_post_moderation_jobs")
        .select("state, created_at, social_posts!inner(moderation_state, status, created_at)")
        .in("state", ["pending", "processing", "error"]);
      if (error) throw error;
      let pending = 0;
      let strandedTerminal = 0;
      let oldestCreatedAt: number | null = null;
      for (const raw of data ?? []) {
        const row = raw as {
          state?: string;
          created_at?: string;
          social_posts?:
            | { moderation_state?: SocialPostModerationState; status?: SocialPostStatus; created_at?: string }
            | Array<{ moderation_state?: SocialPostModerationState; status?: SocialPostStatus; created_at?: string }>;
        };
        const post = Array.isArray(row.social_posts) ? row.social_posts[0] : row.social_posts;
        if (!post || post.status !== "visible" || post.moderation_state !== "pending") continue;
        pending += 1;
        if (row.state === "error") strandedTerminal += 1;
        const created = Date.parse(post.created_at ?? row.created_at ?? "");
        if (Number.isFinite(created)) {
          oldestCreatedAt =
            oldestCreatedAt == null ? created : Math.min(oldestCreatedAt, created);
        }
      }
      return {
        pending,
        strandedTerminal,
        oldestPendingAgeMs:
          oldestCreatedAt == null ? null : Math.max(0, current - oldestCreatedAt),
      };
    }, () => memorySocialPostStore.inspectModerationBacklog(nowMs), false);
  },
};

export function socialPostStore(): SocialPostStore {
  if (requiresSupabaseStore()) return supabaseSocialPostStore;
  return selectStore(memorySocialPostStore, supabaseSocialPostStore);
}

/**
 * A card the server writes for its author on their say-so ("Tell your lot"):
 * "@sam was at the Lamb", "@sam ranked the Lamb above the Harp". It is an
 * ordinary post in every way that matters: mutuals only, carries the venue,
 * starts `pending` in the same moderation queue, and its author edits or
 * deletes it like any other. Only the words are the server's, so no tag, no
 * photo, no hashtag and never a hidden name. The caller decides consent and
 * verifies the actor; this writes exactly one post.
 */
export async function createSystemSocialPostCard(
  actor: SocialPostActor,
  card: { body: string; venueId: string },
  store: SocialPostStore = socialPostStore(),
): Promise<SocialPostDTO> {
  return store.create(actor, {
    kind: "standard",
    visibility: "friends",
    body: card.body,
    area: null,
    venueId: card.venueId,
    hashtags: [],
    commentPolicy: "friends",
    photo: null,
    nameHidden: false,
  });
}
