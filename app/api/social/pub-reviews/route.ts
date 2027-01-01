import { publicApiError } from "@/lib/apiError";
import { isLimited } from "@/lib/pintDrops";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { lotVenueAverage } from "@/lib/socialPostReviews";
import { socialPostReviewStore } from "@/lib/socialPostReviewStore";
import { resolveSocialVenueId } from "@/lib/socialPostVenue.server";
import { hashActor } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * GET /api/social/pub-reviews?venueId=...: what the reader's lot said about one
 * pub, for its pub page. Mutual friends' scored posts the reader may already
 * read, newest first, and their newest scores averaged. Answered to the reader
 * alone; a reader with no lot, or no Social access, gets nothing.
 */
export async function GET(request: Request): Promise<Response> {
  const access = await requireVerifiedSocialActor(request);
  if (!access.ok) {
    return publicApiError(access.error, access.code, access.status, { retryable: access.retryable === true, headers: NO_STORE });
  }
  const venueId = new URL(request.url).searchParams.get("venueId") ?? "";
  if (venueId.length < 1 || venueId.length > 100) {
    return publicApiError("Choose a pub.", "INVALID_VENUE", 400, { headers: NO_STORE });
  }
  const key = `social-pub-reviews:${hashActor(access.actor.profileId)}`;
  if (await isLimited(key, key, 120, 60_000, { read: true })) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true, headers: NO_STORE });
  }
  try {
    const venue = await resolveSocialVenueId(venueId);
    if (!venue.ok) {
      return venue.unavailable
        ? publicApiError("Pub search isn't working right now. Try again.", "VENUE_LOOKUP_UNAVAILABLE", 503, { retryable: true, headers: NO_STORE })
        : publicApiError("Choose a pub.", "INVALID_VENUE", 400, { headers: NO_STORE });
    }
    const { reviews, scores } = await socialPostReviewStore().lotVenue(access.actor, venue.venueId, 20);
    // People are counted by account on the server; the browser gets the
    // reviews without the account ids.
    const summary = lotVenueAverage(scores);
    const shown = reviews.map((review) => ({
      postId: review.postId,
      authorHandle: review.authorHandle,
      rating: review.rating,
      body: review.body,
      photo: review.photo,
      createdAt: review.createdAt,
    }));
    return Response.json({ reviews: shown, summary }, { headers: NO_STORE });
  } catch {
    return publicApiError("We couldn't load your friends' reviews. Try again.", "SOCIAL_REVIEWS_UNAVAILABLE", 503, { retryable: true, headers: NO_STORE });
  }
}
