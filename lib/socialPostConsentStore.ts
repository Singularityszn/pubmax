import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import { memorySocialPostTags, socialPostFromRow, type SocialPostActor } from "@/lib/socialPostStore";
import {
  socialPostDTO,
  type SocialPostDTO,
  type SocialPostVisibility,
} from "@/lib/socialPosts";
import type { Database } from "@/types/database";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { trustedSigningKey } from "@/lib/trustedSigningKey.server";
import { selectStore } from "@/lib/storeBackend";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";

type SocialPostTag = { handle: string };
type SocialPostTagProposal = {
  id: string;
  postId: string;
  authorHandle: string | null;
  state: "proposed" | "approved";
  mediaId: string | null;
  visibility: SocialPostVisibility;
  photoAltText: string | null;
  reviewRevision: number;
  audienceAtApproval: {
    visibility: SocialPostVisibility;
    revision: number;
    shownAt: string | null;
  } | null;
  createdAt: string;
};
type SocialPostTagInboxPage = { proposals: SocialPostTagProposal[]; nextCursor: string | null };
type SocialPostOutboxPage = { posts: SocialPostDTO[]; nextCursor: string | null };
export type SocialPostConsentStoreErrorKind = "invalid" | "conflict" | "unavailable";

export class SocialPostConsentStoreError extends Error {
  constructor(
    message: string,
    readonly kind: SocialPostConsentStoreErrorKind = "unavailable",
  ) {
    super(message);
    this.name = "SocialPostConsentStoreError";
  }
}

type PageInput = { cursor?: string | null; limit: number };
type TagPageInput = PageInput & { lane: "proposed" | "approved" };
type PageCursor = { v: 1; scope: string; createdAt: string; id: string };

function cursorSignature(encoded: string, viewerProfileId: string): Buffer {
  return createHmac("sha256", trustedSigningKey())
    .update(`social-consent-cursor:v1:${viewerProfileId}:${encoded}`)
    .digest();
}

function decodeCursor(
  value: string | null | undefined,
  viewerProfileId: string,
  scope: string,
): PageCursor | null {
  if (!value) return null;
  try {
    if (value.length > 1_000) throw new Error();
    const parts = value.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error();
    const [encoded, rawSignature] = parts;
    const signature = Buffer.from(rawSignature, "base64url");
    const expected = cursorSignature(encoded, viewerProfileId);
    if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) throw new Error();
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as PageCursor;
    if (!parsed || parsed.v !== 1 || parsed.scope !== scope ||
      typeof parsed.createdAt !== "string" || !Number.isFinite(Date.parse(parsed.createdAt)) ||
      typeof parsed.id !== "string" || !/^[0-9a-f-]{36}$/i.test(parsed.id)) throw new Error();
    return parsed;
  } catch {
    throw new SocialPostConsentStoreError("That Social page is not valid.");
  }
}

function encodeCursor(createdAt: string, id: string, viewerProfileId: string, scope: string): string {
  const encoded = Buffer.from(JSON.stringify({ v: 1, scope, createdAt, id }), "utf8").toString("base64url");
  return `${encoded}.${cursorSignature(encoded, viewerProfileId).toString("base64url")}`;
}

function boundedLimit(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new SocialPostConsentStoreError("Social page size is not valid.");
  }
  return limit;
}

function row(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new SocialPostConsentStoreError("Social consent data is unavailable.");
  }
  return value as Record<string, unknown>;
}

type SocialPostConsentRpc =
  | "act_social_post_tag"
  | "read_social_post_media"
  | "read_social_post_outbox"
  | "read_social_post_tags_many"
  | "read_social_tag_inbox";

async function rpc<Name extends SocialPostConsentRpc>(name: Name, input: Database["public"]["Functions"][NoInfer<Name>]["Args"]): Promise<unknown> {
  const { data, error } = await requireSupabaseAdmin().rpc(name, input);
  if (error) {
    throw new SocialPostConsentStoreError(
      error.message,
      error.message === "held post not found" ? "conflict" : "unavailable",
    );
  }
  return data;
}

function rows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new SocialPostConsentStoreError("Social consent data is unavailable.");
  return value.map(row);
}

export type SocialPostConsentStore = {
  /**
   * Active photo tags for each post's current audience,
   * as `viewer` may read them. A null viewer is NOBODY, the signed-out London
   * lane's reader: SQL null matches no author, no tagged person and no block,
   * so only approved tags on public posts come back.
   */
  approvedTags(viewer: SocialPostActor | null, postIds: string[]): Promise<Map<string, SocialPostTag[]>>;
  /** The author's new tag list plus the stored tags `approvedTags` leaves out, less anyone who took this post's tag off. */
  editedTagHandles(author: SocialPostActor, postId: string, handles: string[]): Promise<string[]>;
  /** The stored object behind a post's first photo, as `viewer` (or nobody) may read it. */
  mediaObjectKey(viewer: SocialPostActor | null, mediaId: string): Promise<string | null>;
  tagInbox(viewer: SocialPostActor, input: TagPageInput): Promise<SocialPostTagInboxPage>;
  actOnTag(
    viewer: SocialPostActor,
    proposalId: string,
    action: "approve" | "decline" | "withdraw" | "cancel",
    expectedAudienceRevision?: number,
  ): Promise<void>;
  outbox(viewer: SocialPostActor, input: PageInput): Promise<SocialPostOutboxPage>;
};

async function storedApprovedTags(viewer: SocialPostActor | null, postIds: string[]): Promise<{ postId: string; handle: string }[]> {
  if (selectStore(true, false)) {
    return [...await memorySocialPostTags.approved(viewer, postIds)]
      .flatMap(([postId, tags]) => tags.map(({ handle }) => ({ postId, handle })));
  }
  return rows(await rpc("read_social_post_tags_many", {
    p_viewer: viewer?.profileId ?? null,
    p_post_ids: postIds,
  })).map((item) => {
    if (typeof item.post_id !== "string" || typeof item.handle !== "string") {
      throw new SocialPostConsentStoreError("Social consent data is unavailable.");
    }
    return { postId: item.post_id, handle: item.handle };
  });
}

/** People whose latest tag on this post ended by their own choice. A new photo makes new tag rows, which would otherwise tag them again. */
async function removedByTarget(author: SocialPostActor, postId: string): Promise<Set<string>> {
  if (selectStore(true, false)) return new Set();
  const { data, error } = await requireSupabaseAdmin().from("social_post_tag_proposals")
    .select("state, target:profiles!social_post_tag_proposals_target_profile_id_fkey!inner(handle)")
    .eq("post_id", postId).eq("author_profile_id", author.profileId)
    .order("created_at", { ascending: true });
  if (error) throw new SocialPostConsentStoreError(error.message);
  const latest = new Map(data.map(({ state, target }) => [target.handle.toLowerCase(), state]));
  return new Set([...latest].filter(([, state]) => state === "withdrawn" || state === "declined").map(([handle]) => handle));
}

/** A tagged person keeps the row, so they can still remove the tag, but not the name, the photo or its description. */
async function withFilteredAuthorNames(proposals: SocialPostTagProposal[]): Promise<SocialPostTagProposal[]> {
  const named = new Set(await dropWithdrawnAuthors(proposals, (proposal) => proposal.authorHandle));
  return proposals.map((proposal) => named.has(proposal) ? proposal : { ...proposal, authorHandle: null, mediaId: null, photoAltText: null });
}

export function createSocialPostConsentStore(): SocialPostConsentStore {
  return {
    async approvedTags(viewer, postIds) {
      if (postIds.length === 0) return new Map();
      const approved = await storedApprovedTags(viewer, postIds);
      const result = new Map<string, SocialPostTag[]>();
      for (const { postId, handle } of await dropWithdrawnAuthors(approved, (tag) => tag.handle)) {
        const tags = result.get(postId) ?? [];
        tags.push({ handle });
        result.set(postId, tags);
      }
      return result;
    },
    async editedTagHandles(author, postId, handles) {
      const [stored, removed] = await Promise.all([storedApprovedTags(author, [postId]), removedByTarget(author, postId)]);
      const shown = new Set(await dropWithdrawnAuthors(stored, (tag) => tag.handle));
      const kept = stored.filter((tag) => !shown.has(tag)).map((tag) => tag.handle.toLowerCase());
      return [...new Set([...handles, ...kept])].filter((handle) => !removed.has(handle));
    },
    async mediaObjectKey(viewer, mediaId) {
      const result = rows(await rpc("read_social_post_media", {
        p_viewer: viewer?.profileId ?? null,
        p_media_id: mediaId,
      }));
      if (result.length === 0) return null;
      return typeof result[0]?.object_key === "string" ? result[0].object_key : null;
    },
    async tagInbox(viewer, input) {
      const limit = boundedLimit(input.limit);
      const scope = `tags:${input.lane}`;
      const cursor = decodeCursor(input.cursor, viewer.profileId, scope);
      if (selectStore(true, false)) {
        // Keyless tags publish directly, so the proposed lane is always empty.
        const tagged = input.lane === "proposed" ? [] : memorySocialPostTags.of(viewer)
          .filter(({ tag }) => !cursor || tag.createdAt < cursor.createdAt || (tag.createdAt === cursor.createdAt && tag.id < cursor.id));
        const page = tagged.slice(0, limit).map(({ tag, post }): SocialPostTagProposal => ({
          id: tag.id,
          postId: post.id,
          mediaId: socialMemoryBlocked(viewer.profileId, post.authorProfileId) ? null : post.photo?.mediaId ?? null,
          authorHandle: post.nameHidden ? null : post.authorHandle,
          state: "approved",
          visibility: post.visibility,
          photoAltText: socialMemoryBlocked(viewer.profileId, post.authorProfileId) ? null : post.photo?.altText ?? null,
          reviewRevision: post.revision,
          audienceAtApproval: { visibility: post.visibility, revision: post.revision, shownAt: tag.createdAt },
          createdAt: tag.createdAt,
        }));
        const last = page.at(-1);
        return {
          proposals: await withFilteredAuthorNames(page),
          nextCursor: tagged.length > limit && last ? encodeCursor(last.createdAt, last.id, viewer.profileId, scope) : null,
        };
      }
      const parsed = rows(await rpc("read_social_tag_inbox", {
        p_viewer: viewer.profileId,
        p_lane: input.lane,
        p_before_created_at: cursor?.createdAt ?? null,
        p_before_id: cursor?.id ?? null,
        p_limit: limit + 1,
      })).map((item) => {
        if (
          typeof item.proposal_id !== "string" || typeof item.post_id !== "string" ||
          (item.media_id !== null && typeof item.media_id !== "string") || (item.author_handle !== null && typeof item.author_handle !== "string") ||
          (item.state !== "proposed" && item.state !== "approved") ||
          (item.visibility !== "public" && item.visibility !== "friends" && item.visibility !== "private") ||
          (item.photo_alt_text !== null && typeof item.photo_alt_text !== "string") || !Number.isInteger(item.review_revision) ||
          typeof item.created_at !== "string"
        ) throw new SocialPostConsentStoreError("Social consent data is unavailable.");
        if (item.state === "proposed" && (item.media_id === null || item.photo_alt_text === null)) {
          throw new SocialPostConsentStoreError("Social consent data is unavailable.");
        }
        const hasAudience = item.audience_visibility !== null || item.audience_revision !== null || item.audience_shown_at !== null;
        if ((item.state === "approved") !== hasAudience) {
          throw new SocialPostConsentStoreError("Social consent data is unavailable.");
        }
        if (hasAudience && (
          (item.audience_visibility !== "public" && item.audience_visibility !== "friends" && item.audience_visibility !== "private") ||
          !Number.isInteger(item.audience_revision) || (item.audience_shown_at !== null && typeof item.audience_shown_at !== "string")
        )) throw new SocialPostConsentStoreError("Social consent data is unavailable.");
        return {
          id: item.proposal_id,
          postId: item.post_id,
          mediaId: item.media_id,
          authorHandle: item.author_handle,
          state: item.state as "proposed" | "approved",
          visibility: item.visibility as SocialPostVisibility,
          photoAltText: item.photo_alt_text,
          reviewRevision: Number(item.review_revision),
          audienceAtApproval: hasAudience ? {
            visibility: item.audience_visibility as SocialPostVisibility,
            revision: Number(item.audience_revision),
            shownAt: item.audience_shown_at as string | null,
          } : null,
          createdAt: item.created_at,
        };
      });
      const page = parsed.slice(0, limit);
      const last = page.at(-1);
      return {
        proposals: await withFilteredAuthorNames(page),
        nextCursor: parsed.length > limit && last
          ? encodeCursor(last.createdAt, last.id, viewer.profileId, scope)
          : null,
      };
    },
    async actOnTag(viewer, proposalId, action, expectedAudienceRevision) {
      if (selectStore(true, false)) {
        if ((action === "withdraw" || action === "cancel") && memorySocialPostTags.remove(viewer, proposalId, action)) return;
        throw new SocialPostConsentStoreError("Tag choice was not saved.");
      }
      const result = await rpc("act_social_post_tag", {
        p_actor: viewer.profileId,
        p_proposal_id: proposalId,
        p_action: action,
        p_expected_audience_revision: action === "approve" ? expectedAudienceRevision ?? null : null,
      });
      if (result !== true) throw new SocialPostConsentStoreError("Tag choice was not saved.");
    },
    async outbox(viewer, input) {
      const limit = boundedLimit(input.limit);
      const scope = "outbox";
      const cursor = decodeCursor(input.cursor, viewer.profileId, scope);
      const parsed = rows(await rpc("read_social_post_outbox", {
        p_owner: viewer.profileId,
        p_before_created_at: cursor?.createdAt ?? null,
        p_before_id: cursor?.id ?? null,
        p_limit: limit + 1,
      })).map((item) => socialPostDTO(socialPostFromRow(item), {
        exactVenue: typeof item.venue_id === "string",
        viewerProfileId: viewer.profileId,
      }));
      const page = parsed.slice(0, limit);
      const last = page.at(-1);
      return {
        posts: page,
        nextCursor: parsed.length > limit && last
          ? encodeCursor(last.createdAt, last.id, viewer.profileId, scope)
          : null,
      };
    },
  };
}

export const socialPostConsentStore = createSocialPostConsentStore();
