import "server-only";

import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import {
  lotVenueAverage,
  newestPerFriend,
  rankSocialReviews,
  type SocialLotRankingEntry,
  type SocialLotScore,
  type SocialLotVenueReview,
  type SocialPostReview,
  type SocialPubRankingEntry,
} from "@/lib/socialPostReviews";
import { isMissingTableSchema, onMissingDurableWrite, selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin, requiresSupabaseStore } from "@/lib/supabase";
import { requireVenueAliasResolver } from "@/lib/venueAliases";

type ReviewActor = { profileId: string };

export class SocialPostReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SocialPostReviewError";
  }
}

/** What a reader's lot said about one pub. */
type SocialLotVenue = {
  /** Their scored posts, newest first, as many as the reader asked for. */
  reviews: SocialLotVenueReview[];
  /** The newest score of every friend, however many posts there are. */
  scores: SocialLotScore[];
};

export type SocialPostReviewStore = {
  /** Scores the actor's own post, which must name a venue. Re-scoring replaces. */
  attach(actor: ReviewActor, post: { id: string; venueId: string }, rating: number): Promise<SocialPostReview>;
  /** Scores for posts the caller has already been allowed to read. */
  forPosts(postIds: readonly string[]): Promise<Map<string, SocialPostReview>>;
  /** The actor's own list: newest score per pub, best first. */
  ranking(actor: ReviewActor, limit?: number): Promise<Array<Omit<SocialPubRankingEntry, "venueName">>>;
  /** Your lot's pubs: mutual friends' newest scores averaged, for this reader only. */
  lotRanking(actor: ReviewActor, limit?: number): Promise<Array<Omit<SocialLotRankingEntry, "venueName">>>;
  /** Your lot's scored posts and scores for one pub, for this reader only. */
  lotVenue(actor: ReviewActor, venueId: string, limit?: number): Promise<SocialLotVenue>;
};

type StoredSocialPostReviews = Omit<SocialPostReviewStore, "lotRanking" | "lotVenue"> & {
  /** Every scored post of the reader's mutual friends, at these pub ids or at all of them. */
  lotScores(actor: ReviewActor, venueIds?: readonly string[]): Promise<LotScore[]>;
  /** The words and photo of posts that lotScores has just returned. */
  lotPosts(postIds: readonly string[]): Promise<Map<string, Pick<SocialLotVenueReview, "body" | "photo">>>;
};

type LotScore = SocialLotScore & { postId: string; venueId: string };

type MemoryReview = {
  postId: string;
  authorProfileId: string;
  venueId: string;
  rating: number;
  updatedAt: string;
};

export function createMemorySocialPostReviewStore(options: { now?: () => Date } = {}): StoredSocialPostReviews {
  const reviews = new Map<string, MemoryReview>();
  const now = options.now ?? (() => new Date());
  return {
    async attach(actor, post, rating) {
      const held = reviews.get(post.id);
      if (held && held.authorProfileId !== actor.profileId) throw new SocialPostReviewError("Social review post not found.");
      reviews.set(post.id, {
        postId: post.id,
        authorProfileId: actor.profileId,
        venueId: post.venueId,
        rating,
        updatedAt: now().toISOString(),
      });
      return { rating };
    },
    async forPosts(postIds) {
      const found = new Map<string, SocialPostReview>();
      for (const id of postIds) {
        const review = reviews.get(id);
        if (review) found.set(id, { rating: review.rating });
      }
      return found;
    },
    async ranking(actor, limit = 50) {
      const own = [...reviews.values()]
        .filter((review) => review.authorProfileId === actor.profileId)
        .map((review) => ({
          postId: review.postId,
          venueId: review.venueId,
          venueName: null,
          rating: review.rating,
          reviewedAt: review.updatedAt,
        }));
      return rankSocialReviews(own, limit).map((entry) => ({
        postId: entry.postId,
        venueId: entry.venueId,
        rating: entry.rating,
        reviewedAt: entry.reviewedAt,
      }));
    },
    // Process memory knows scores but not who follows whom or who may read
    // which post, so it answers no lot rather than a wrong one.
    async lotScores() {
      return [];
    },
    async lotPosts() {
      return new Map();
    },
  };
}

const memorySocialPostReviewStore = createMemorySocialPostReviewStore();

async function durableOrMemory<T>(operation: () => Promise<T>, fallback: () => Promise<T>, write: boolean): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!isMissingTableSchema(error, ["social_post_reviews"])) throw error;
    if (requiresSupabaseStore()) throw error;
    if (!write) return fallback();
    return onMissingDurableWrite({ storeTag: "social-post-reviews", migrationHint: "apply migration 0182", fallback });
  }
}

/** The most the database answers for one person's list (0182). */
const MAX_RANKED = 200;
const SCORE_PAGE = 500;

const supabaseSocialPostReviewStore: StoredSocialPostReviews = {
  async attach(actor, post, rating) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("attach_social_post_review", {
        p_post_id: post.id,
        p_author_profile_id: actor.profileId,
        p_rating: rating,
      });
      if (error) {
        if (/Social review/i.test(error.message)) throw new SocialPostReviewError(error.message);
        throw error;
      }
      const row = (data ?? [])[0] as { rating?: unknown } | undefined;
      if (!row) throw new Error("Social review was not saved.");
      return { rating: Number(row.rating) };
    }, () => memorySocialPostReviewStore.attach(actor, post, rating), true);
  },
  async forPosts(postIds) {
    if (postIds.length === 0) return new Map();
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin()
        .from("social_post_reviews")
        .select("post_id, rating")
        .in("post_id", [...postIds]);
      if (error) throw error;
      return new Map((data ?? []).map((row) => [String(row.post_id), { rating: Number(row.rating) }]));
    }, () => memorySocialPostReviewStore.forPosts(postIds), false);
  },
  async ranking(actor, limit = 50) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("read_own_social_pub_ranking", {
        p_author_profile_id: actor.profileId,
        p_limit: limit,
      });
      if (error) throw error;
      return (data ?? []).map((row: Record<string, unknown>) => ({
        postId: String(row.post_id),
        venueId: String(row.venue_id),
        rating: Number(row.rating),
        reviewedAt: String(row.reviewed_at),
      }));
    }, () => memorySocialPostReviewStore.ranking(actor, limit), false);
  },
  // Only a mutual friend may see the exact pub of a post (social_post_exact_venue_allowed).
  // The joins ask for that before any limit, in one read for any number of friends. A post
  // with a hidden name stays out, because a score names its author.
  async lotScores(actor, venueIds) {
    return durableOrMemory(async () => {
      const found: LotScore[] = [];
      let after = "";
      for (;;) {
        let page = requireSupabaseAdmin().from("social_posts")
          .select(`id, venue_id, author_profile_id, author_handle, created_at, social_post_reviews!inner(rating),
            author:profiles!social_posts_author_profile_id_fkey!inner(
              id,
              followee:follows!follows_followee_id_fkey!inner(id),
              follower:follows!follows_follower_id_fkey!inner(id),
              blocked:social_blocks!social_blocks_blocked_profile_id_fkey(created_at),
              blocks:social_blocks!social_blocks_blocker_profile_id_fkey(created_at)
            )`)
          .eq("status", "visible").eq("moderation_state", "approved").in("visibility", ["public", "friends"])
          .eq("author_name_hidden", false).neq("author_profile_id", actor.profileId).not("venue_id", "is", null)
          .eq("author.followee.follower_id", actor.profileId).eq("author.follower.followee_id", actor.profileId)
          .eq("author.blocked.blocker_profile_id", actor.profileId)
          .eq("author.blocks.blocked_profile_id", actor.profileId);
        if (venueIds) page = page.in("venue_id", [...venueIds]);
        if (after) page = page.gt("id", after);
        const { data, error } = await page.order("id").limit(SCORE_PAGE);
        if (error || !data) throw error ?? new Error("Social scores unavailable");
        for (const row of data) {
          if (row.author.blocked.length > 0 || row.author.blocks.length > 0) continue;
          found.push({
            postId: row.id,
            venueId: String(row.venue_id),
            authorProfileId: row.author_profile_id,
            authorHandle: row.author_handle,
            rating: Number(row.social_post_reviews.rating),
            createdAt: row.created_at,
          });
        }
        const last = data.at(-1);
        if (!last || data.length < SCORE_PAGE) return found;
        after = last.id;
      }
    }, () => memorySocialPostReviewStore.lotScores(actor, venueIds), false);
  },
  async lotPosts(postIds) {
    if (postIds.length === 0) return new Map();
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().from("social_posts")
        .select("id, body, photo_media_id, photo_alt_text")
        .in("id", [...postIds]).eq("status", "visible").eq("moderation_state", "approved");
      if (error || !data) throw error ?? new Error("Social posts unavailable");
      return new Map(data.map((row) => [row.id, {
        body: row.body ?? "",
        photo: row.photo_media_id ? { url: `/api/social/media/${row.photo_media_id}`, altText: row.photo_alt_text ?? "" } : null,
      }]));
    }, () => memorySocialPostReviewStore.lotPosts(postIds), false);
  },
};

const newestFirst = (left: LotScore, right: LotScore) =>
  right.createdAt.localeCompare(left.createdAt) || right.postId.localeCompare(left.postId);

/** Scores under a pub's former ids count as scores of the pub, one voice for each friend. */
export function reviewsOnCurrentPubs(stored: StoredSocialPostReviews): SocialPostReviewStore {
  const lotScores = async (actor: ReviewActor, venueIds?: readonly string[]) =>
    (await dropWithdrawnAuthors(await stored.lotScores(actor, venueIds), (score) => score.authorHandle)).sort(newestFirst);
  return {
    attach: stored.attach,
    forPosts: stored.forPosts,
    async ranking(actor, limit = 50) {
      const [rows, aliases] = await Promise.all([stored.ranking(actor, MAX_RANKED), requireVenueAliasResolver({ joined: false })]);
      return rankSocialReviews(rows.map((row) => ({ ...row, venueId: aliases.canonical(row.venueId), venueName: null })), limit);
    },
    async lotVenue(actor, venueId, limit = 20) {
      const scores = await lotScores(actor, (await requireVenueAliasResolver({ joined: false })).storedIds(venueId));
      const shown = scores.slice(0, limit);
      const posts = await stored.lotPosts(shown.map((score) => score.postId));
      return {
        reviews: shown.flatMap(({ postId, authorProfileId, authorHandle, rating, createdAt }) => {
          const post = posts.get(postId);
          return post ? [{ postId, authorProfileId, authorHandle, rating, createdAt, ...post }] : [];
        }),
        scores: newestPerFriend(scores),
      };
    },
    async lotRanking(actor, limit = 50) {
      const [rows, aliases] = await Promise.all([lotScores(actor), requireVenueAliasResolver({ joined: false })]);
      const pubs = new Map<string, LotScore[]>();
      for (const row of rows) {
        const venueId = aliases.canonical(row.venueId);
        const held = pubs.get(venueId);
        if (held) held.push(row);
        else pubs.set(venueId, [row]);
      }
      return [...pubs].flatMap(([venueId, posts]) => {
        const scores = newestPerFriend(posts).sort((left, right) => right.rating - left.rating || newestFirst(left, right));
        const summary = lotVenueAverage(scores);
        return summary ? [{
          venueId,
          averageRating: summary.average,
          raterCount: summary.raters,
          raterHandles: scores.slice(0, 3).map((score) => score.authorHandle),
          lastReviewedAt: scores.map((score) => score.createdAt).sort().at(-1) ?? "",
        }] : [];
      }).sort((left, right) => right.averageRating - left.averageRating || right.raterCount - left.raterCount
        || right.lastReviewedAt.localeCompare(left.lastReviewedAt) || left.venueId.localeCompare(right.venueId))
        .slice(0, limit);
    },
  };
}

export function socialPostReviewStore(): SocialPostReviewStore {
  return reviewsOnCurrentPubs(selectStore(memorySocialPostReviewStore, supabaseSocialPostReviewStore));
}
