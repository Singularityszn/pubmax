import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { normalizeHandle } from "@/lib/handleNormalize";
import type { SocialPostDTO } from "@/lib/socialPosts";
import type { SocialPubRankingEntry } from "@/lib/socialPubRankings";
import { parseSocialReviewRating } from "@/lib/socialPostReviews";

import "./firstStopTicket.css";

export type TicketReview = Pick<SocialPostDTO,
  "venueId" | "venueName" | "venueProjected" | "visibility" | "moderationState" |
  "ownedByViewer" | "nameHidden" | "author" | "review"
>;

type Props = {
  viewerHandle: string;
  posts: readonly TicketReview[];
  compared: readonly SocialPubRankingEntry[];
  rows: readonly { venueId: string; venueName: string | null; stars: number | null }[];
};

function ratedByMates(posts: readonly TicketReview[], viewerHandle: string) {
  const seen = new Set<string>();
  const picks = new Map<string, { handle: string; rating: number; venueName: string }>();
  // Handles are snapshots, not stable author IDs. Only the newest visible
  // rating per pub can supply a name on this ticket, even across a rename.
  for (const post of posts) {
    const { venueId, venueName, author: { handle } } = post;
    if (post.visibility === "private" || post.moderationState !== "approved" || post.ownedByViewer ||
      post.nameHidden !== false || !handle || handle === viewerHandle || normalizeHandle(handle) !== handle ||
      post.venueProjected !== true || typeof venueId !== "string" || !venueId || !venueName || isNationalBaseVenueId(venueId)) continue;
    const rating = parseSocialReviewRating(post.review?.rating);
    if (!rating || seen.has(venueId)) continue;
    seen.add(venueId);
    // Public posts can supersede a rating but do not establish a mutual friendship.
    if (post.visibility === "friends" && rating >= 4) picks.set(venueId, { handle, rating, venueName });
  }
  return picks;
}

export default function FirstStopTicket({ viewerHandle, posts, compared, rows }: Props) {
  const mates = ratedByMates(posts, viewerHandle);
  const favourites = (compared.length
    ? compared.filter((pub) => pub.band === "loved")
    : rows.filter((pub) => (parseSocialReviewRating(pub.stars) ?? 0) >= 4))
    .filter((pub) => pub.venueName && typeof pub.venueId === "string" && !isNationalBaseVenueId(pub.venueId));
  const pick = favourites.find((pub) => mates.has(pub.venueId)) ?? favourites[0];
  const venueId = pick?.venueId ?? (rows.length === 0 ? mates.keys().next().value : null);
  if (!venueId) return null;
  const mate = mates.get(venueId);
  const venueName = pick?.venueName ?? mate?.venueName;
  const mine = pick && ("stars" in pick ? `You gave it ${pick.stars}/5.` : "You loved it.");
  const href = cityAwareMapPath(cityIdFromVenueId(venueId), new URLSearchParams({ mode: "build", plan: "1", pubs: venueId }));
  return (
    <section className="firstStopTicket" aria-labelledby="first-stop-pub">
      <div className="firstStopTicket__line">
        <span>{mate ? <>{pick ? "You + " : "From "}@{mate.handle}</> : "Your pick"}</span>
        <span className="firstStopTicket__stamp">First stop?</span>
      </div>
      <h2 id="first-stop-pub">{venueName}</h2>
      <p>{mine} {mate ? `They gave it ${mate.rating}/5.` : "Fancy going back?"}</p>
      <div className="firstStopTicket__foot">
        <Button asChild shape="pill">
          <Link<string> prefetch={false} href={href}>Plan a night <ArrowRight aria-hidden="true" size={ICON_SIZE.inline} /></Link>
        </Button>
      </div>
    </section>
  );
}
