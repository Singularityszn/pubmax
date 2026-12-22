import "server-only";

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
  /** Your lot's scored posts and scores for one pub, for this reader only (0187). */
  lotVenue(actor: ReviewActor, venueId: string, limit?: number): Promise<SocialLotVenue>;
};

type MemoryReview = {
  postId: string;
  authorProfileId: string;
  venueId: string;
  rating: number;
  updatedAt: string;
};

export function createMemorySocialPostReviewStore(options: { now?: () => Date } = {}): SocialPostReviewStore {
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
    async lotRanking() {
      return [];
    },
    async lotVenue() {
      return { reviews: [], scores: [] };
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

/** The most the database answers for one list or one pub (0182, 0184, 0187). */
const MAX_RANKED = 200;
const MAX_VENUE_REVIEWS = 50;
const SCORE_PAGE = 500;
const RELATIONSHIP_BATCH = 10;

/**
 * The scores of people whose every post on the pub is older than the newest 50.
 * The rule is the one 0187 reads by (social_post_readable, and no block): an
 * approved post, a friends post only from a mutual follow.
 */
async function olderLotScores(actor: ReviewActor, venueId: string, held: readonly SocialLotScore[]): Promise<SocialLotScore[]> {
  const admin = requireSupabaseAdmin();
  const settled = [actor.profileId, ...held.map((score) => score.authorProfileId)].join(",");
  const byAuthor = new Map<string, Array<SocialLotScore & { open: boolean }>>();
  let after = "";
  for (;;) {
    let page = admin.from("social_posts")
      .select("id, author_profile_id, author_handle, visibility, created_at, social_post_reviews!inner(rating)")
      .eq("venue_id", venueId).eq("status", "visible").eq("moderation_state", "approved").in("visibility", ["public", "friends"])
      .not("author_profile_id", "in", `(${settled})`);
    if (after) page = page.gt("id", after);
    const { data, error } = await page.order("id").limit(SCORE_PAGE);
    if (error || !data) throw error ?? new Error("Social scores unavailable");
    for (const row of data) {
      byAuthor.set(row.author_profile_id, [...(byAuthor.get(row.author_profile_id) ?? []), {
        authorProfileId: row.author_profile_id,
        authorHandle: row.author_handle,
        rating: Number(row.social_post_reviews.rating),
        createdAt: row.created_at,
        open: row.visibility === "public",
      }]);
    }
    const last = data.at(-1);
    if (!last || data.length < SCORE_PAGE) break;
    after = last.id;
  }
  const authors = [...byAuthor];
  const readable: SocialLotScore[] = [];
  for (let start = 0; start < authors.length; start += RELATIONSHIP_BATCH) {
    const batch = await Promise.all(authors.slice(start, start + RELATIONSHIP_BATCH).map(async ([author, scores]) => {
      const { data, error } = await admin.rpc("social_relationship_between_profiles", {
        p_first_profile_id: actor.profileId,
        p_second_profile_id: author,
      });
      if (error) throw error;
      if (data === "mutual") return scores;
      return data === "not_mutual" ? scores.filter((score) => score.open) : [];
    }));
    readable.push(...batch.flat());
  }
  return newestPerFriend(readable);
}

const supabaseSocialPostReviewStore: SocialPostReviewStore = {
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
  async lotRanking(actor, limit = 50) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("read_lot_social_pub_ranking", {
        p_viewer_profile_id: actor.profileId,
        p_limit: limit,
      });
      if (error) {
        // A deploy that runs ahead of 0184 shows an empty lot, not an error.
        if (error.code === "PGRST202" || /could not find the function/i.test(error.message)) return [];
        throw error;
      }
      return (data ?? []).map((row) => ({
        venueId: String(row.venue_id),
        averageRating: Number(row.average_rating),
        raterCount: Number(row.rater_count),
        raterHandles: Array.isArray(row.rater_handles) ? row.rater_handles.map(String) : [],
        lastReviewedAt: String(row.last_reviewed_at),
      }));
    }, () => memorySocialPostReviewStore.lotRanking(actor, limit), false);
  },
  async lotVenue(actor, venueId, limit = 20) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("read_lot_venue_social_reviews", {
        p_viewer_profile_id: actor.profileId,
        p_venue_id: venueId,
        p_limit: MAX_VENUE_REVIEWS,
      });
      if (error) {
        // A deploy that runs ahead of 0187 shows no lot section, not an error.
        if (error.code === "PGRST202" || /could not find the function/i.test(error.message)) return { reviews: [], scores: [] };
        throw error;
      }
      const reviews = (data ?? []).map((row) => ({
        postId: String(row.post_id),
        authorProfileId: String(row.author_profile_id),
        authorHandle: String(row.author_handle),
        rating: Number(row.rating),
        body: String(row.body ?? ""),
        photo: row.photo_media_id
          ? { url: `/api/social/media/${row.photo_media_id}`, altText: String(row.photo_alt_text ?? "") }
          : null,
        createdAt: String(row.created_at),
      }));
      const scores: SocialLotScore[] = newestPerFriend(reviews);
      if (reviews.length === MAX_VENUE_REVIEWS) scores.push(...await olderLotScores(actor, venueId, scores));
      return { reviews: reviews.slice(0, limit), scores };
    }, () => memorySocialPostReviewStore.lotVenue(actor, venueId, limit), false);
  },
};

/** Scores under a pub's former ids count as scores of the pub, one voice for each friend. */
export function reviewsOnCurrentPubs(stored: SocialPostReviewStore): SocialPostReviewStore {
  async function lotVenue(actor: ReviewActor, venueId: string, limit = 20): Promise<SocialLotVenue> {
    const ids = (await requireVenueAliasResolver({ joined: false })).storedIds(venueId);
    const read = await Promise.all(ids.map((id) => stored.lotVenue(actor, id, limit)));
    return {
      reviews: read.flatMap((part) => part.reviews)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.postId.localeCompare(left.postId))
        .slice(0, limit),
      scores: newestPerFriend(read.flatMap((part) => part.scores)),
    };
  }
  return {
    attach: stored.attach,
    forPosts: stored.forPosts,
    lotVenue,
    async ranking(actor, limit = 50) {
      const [rows, aliases] = await Promise.all([stored.ranking(actor, MAX_RANKED), requireVenueAliasResolver({ joined: false })]);
      return rankSocialReviews(rows.map((row) => ({ ...row, venueId: aliases.canonical(row.venueId), venueName: null })), limit);
    },
    async lotRanking(actor, limit = 50) {
      const [rows, aliases] = await Promise.all([stored.lotRanking(actor, MAX_RANKED), requireVenueAliasResolver({ joined: false })]);
      const pubs = new Map<string, typeof rows>();
      for (const row of rows) {
        const venueId = aliases.canonical(row.venueId);
        pubs.set(venueId, [...(pubs.get(venueId) ?? []), { ...row, venueId }]);
      }
      // The database averages each id alone, and a full answer can leave one id
      // of a pub out. Only the scores themselves say who scored the pub.
      const full = rows.length === MAX_RANKED;
      const entries = await Promise.all([...pubs].map(async ([venueId, parts]) => {
        const [only] = parts;
        if (only && parts.length === 1 && !(full && aliases.storedIds(venueId).length > 1)) return only;
        const { scores } = await lotVenue(actor, venueId);
        const summary = lotVenueAverage(scores);
        if (!summary) return null;
        return {
          venueId,
          averageRating: summary.average,
          raterCount: summary.raters,
          raterHandles: scores.sort((left, right) => right.rating - left.rating || right.createdAt.localeCompare(left.createdAt))
            .slice(0, 3).map((score) => score.authorHandle),
          lastReviewedAt: parts.map((part) => part.lastReviewedAt).sort().at(-1) ?? "",
        };
      }));
      return entries.filter((entry) => entry !== null)
        .sort((left, right) => right.averageRating - left.averageRating || right.raterCount - left.raterCount
          || right.lastReviewedAt.localeCompare(left.lastReviewedAt) || left.venueId.localeCompare(right.venueId))
        .slice(0, limit);
    },
  };
}

export function socialPostReviewStore(): SocialPostReviewStore {
  return reviewsOnCurrentPubs(selectStore(memorySocialPostReviewStore, supabaseSocialPostReviewStore));
}
