"use client";

import { Heart } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { Fragment, useRef, useState, type MouseEventHandler, type ReactNode, type Ref } from "react";

import PriceBadge from "@/components/PriceBadge";
import HandleAvatar from "@/components/profile/HandleAvatar";
import SocialPostActions, { type SocialPostReactionActions } from "@/components/social/SocialPostActions";
import SocialMediaReview from "@/components/social/SocialMediaReview";
import SocialPostVideoPlayer from "@/components/social/SocialPostVideoPlayer";
import { profilePath } from "@/lib/appLink";
import { formatGbp } from "@/lib/formatGbp";
import { getNightArea } from "@/lib/nightAreas";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { relativeTime } from "@/lib/relativeTime";
import {
  HIDDEN_NAME_AUTHOR_LABEL,
  HIDDEN_NAME_CONTROL_LINE,
  HIDDEN_NAME_OWN_LINE,
  HIDDEN_NAME_READER_LINE,
} from "@/lib/socialHiddenName";
import type { SocialPostDTO } from "@/lib/socialPosts";
import {
  SOCIAL_POST_CONTROL_LINE,
  SOCIAL_POST_ORDER_LINE,
  SOCIAL_POST_REASON_SUMMARY,
  socialPostReason,
  socialPostReasonLine,
  type SocialPostLane,
} from "@/lib/socialPostReason";
import { formatSocialReviewRating } from "@/lib/socialPostReviews";
import { socialTagHref } from "@/lib/socialShell";
import { venueMapUrl } from "@/lib/venueMapUrl";

import "./socialPostCard.css";

// ONE POST CARD, read on /social and on a profile's Posts section. It lives
// here rather than inside the Social page so a profile can show a post without
// loading the whole Social page. Editing is the page's business, so the
// composer rides in through `editor` and this card never imports it.
//
// THE ORDER IS FIXED: who scored which pub, the picture, the words, the
// reactions, then the time. A star review shows once, as "4.5 / 5" in the meta
// line. The 0-10 ranking score is private to its owner and is not on a post.
//
// A HASHTAG IS A WAY IN: each one links to the Across-town lane filtered to it.

/** What the card reads: a full `SocialPostDTO` or a projection of one. */
export type SocialPostCardPost = Pick<
  SocialPostDTO,
  "id" | "kind" | "visibility" | "body" | "area" | "hashtags" | "photo" | "nameHidden" | "createdAt" | "editedAt"
> & {
  author: { handle: string | null; avatarUrl?: string };
} & Partial<Pick<
  SocialPostDTO,
  "tags" | "ownedByViewer" | "venueId" | "venueName" | "venueProjected" | "pintPrice" | "review" | "video" | "extraPhotos" | "commentPolicy" | "moderationState"
>>;

/** The post's media: a carousel, one photo, or a reel, edge to edge. */
function PostMedia({ post, onOpenVideo, onPhotoCheer }: {
  post: SocialPostCardPost;
  onOpenVideo?: (postId: string, opener: HTMLButtonElement) => void;
  onPhotoCheer?: () => void;
}) {
  const [burst, setBurst] = useState(0);
  const firstTap = useRef<{ image: HTMLImageElement; time: number; x: number; y: number } | null>(null);
  const mediaHeld = post.moderationState !== undefined && post.moderationState !== "approved";
  const photoHeld = mediaHeld || (post.photo?.moderationState !== undefined && post.photo.moderationState !== "approved");
  const onPhotoClick: MouseEventHandler<HTMLImageElement> | undefined = onPhotoCheer ? (event) => {
    if (event.detail === 0) return;
    const tap = { image: event.currentTarget, time: event.timeStamp, x: event.clientX, y: event.clientY };
    const previous = firstTap.current;
    if (previous?.image === tap.image && tap.time - previous.time <= 300 &&
      Math.hypot(tap.x - previous.x, tap.y - previous.y) <= 24) {
      firstTap.current = null;
      setBurst((value) => value + 1);
      onPhotoCheer();
    } else {
      firstTap.current = tap;
    }
  } : undefined;
  const photos = [
    ...(post.photo ? [{ key: post.photo.mediaId, src: photoHeld ? undefined : `/api/social/media/${post.photo.mediaId}`, altText: post.photo.altText, held: photoHeld }] : []),
    ...(post.extraPhotos ?? []).map((extra) => ({
      key: extra.mediaId,
      src: extra.url,
      altText: extra.altText,
      held: extra.moderationState !== "approved",
    })),
  ];

  const video = post.video && !mediaHeld ? post.video : null;

  return (
    <>
      {photos.length > 0 || video ? <div className="socialPostVisual">
        <ul className="socialPostStrip" aria-label={photos.length > 1 ? `${photos.length} photos` : undefined}>
          {video ? (
            <li className="socialPostStrip__tile socialPostStrip__tile--video">
              <SocialPostVideoPlayer video={video} caption={post.body} onOpen={onOpenVideo ? (opener) => onOpenVideo(post.id, opener) : undefined} />
            </li>
          ) : null}
          {photos.map((photo) => (
            <li key={photo.key} className="socialPostStrip__tile">
              {!photo.src ? <SocialMediaReview tile /> : (
                // eslint-disable-next-line @next/next/no-img-element -- private signed delivery route.
                <img
                  src={photo.src}
                  alt={photo.altText}
                  loading="lazy"
                  decoding="async"
                  className={onPhotoCheer ? "socialPostPhoto--cheer" : undefined}
                  onClick={onPhotoClick}
                />
              )}
              {photo.src && photo.held ? <span className="socialPostStrip__held">Only you can see this unpublished photo.</span> : null}
            </li>
          ))}
        </ul>
      {burst > 0 ? <Heart key={burst} className="socialPostHeartBurst" aria-hidden="true" onAnimationEnd={() => setBurst(0)} /> : null}
      </div> : null}
      {post.video && mediaHeld ? <SocialMediaReview kind="Video" /> : null}
    </>
  );
}

/**
 * A disclosure, not a control: the lane rule that let this post in, read back
 * by `lib/socialPostReason.ts`. Nothing on the card is ranked.
 */
function PostWhy({ lane, post, areaName }: { lane: SocialPostLane; post: SocialPostCardPost; areaName: string | null }) {
  return (
    <details className="socialPostWhy">
      <summary>{SOCIAL_POST_REASON_SUMMARY}</summary>
      <p>
        {socialPostReasonLine(socialPostReason(lane, { ownedByViewer: post.ownedByViewer === true, visibility: post.visibility }), {
          handle: post.author.handle ?? HIDDEN_NAME_AUTHOR_LABEL,
          visibility: post.visibility,
          areaName,
        })}
      </p>
      <p>{SOCIAL_POST_ORDER_LINE}</p>
      {post.ownedByViewer ? null : <p>{post.author.handle ? SOCIAL_POST_CONTROL_LINE : HIDDEN_NAME_CONTROL_LINE}</p>}
    </details>
  );
}

/** Each hashtag is a way into Across town. */
function PostTags({ hashtags }: { hashtags: string[] }) {
  if (hashtags.length === 0) return null;
  return (
    <p className="socialPostTags">
      {hashtags.map((tag) =>
        <Link<string> key={tag} data-pressable prefetch={false} href={socialTagHref(tag)}>#{tag}</Link>)}
    </p>
  );
}

/** The row under a post: a reader's cheers and comments. */
function PostActionRow({ post, interactive, reactionRef, planHref }: {
  post: SocialPostCardPost;
  interactive: boolean;
  reactionRef: Ref<SocialPostReactionActions>;
  planHref?: Route;
}) {
  return interactive ? (
    <SocialPostActions postId={post.id} reactionRef={reactionRef} commentsLocked={post.commentPolicy === "locked"} planHref={planHref}
      shareable={post.visibility !== "private" && (!post.moderationState || post.moderationState === "approved")} />
  ) : null;
}

export default function SocialPostCard({ post, lane, editor = null, interactive = false, onOpenVideo }: { post: SocialPostCardPost; lane?: SocialPostLane; editor?: ReactNode; interactive?: boolean; onOpenVideo?: (postId: string, opener: HTMLButtonElement) => void }) {
  const reactionRef = useRef<SocialPostReactionActions>(null);
  const area = post.area ? getNightArea(post.area) : null;
  const exactVenueId = post.venueProjected ? post.venueId ?? null : null;
  const venueName = exactVenueId ? post.venueName ?? null : null;
  const pintPrice = post.pintPrice;
  const review = exactVenueId && post.review ? post.review : null;
  const when = relativeTime(post.createdAt);
  const mates = [...new Set([...(post.tags ?? []), ...(post.photo?.tags ?? [])].map((tag) => tag.handle))];
  const price = pintPrice && exactVenueId ? pintPrice : null;
  const audience = { friends: "Mutual friends", private: "Only you", public: "Public" }[post.visibility];
  const avatar = (
    <HandleAvatar
      handle={post.author.handle ?? HIDDEN_NAME_AUTHOR_LABEL}
      avatarUrl={post.author.avatarUrl}
      className="socialPostAvatar"
      imageClassName="socialPostAvatar"
      size={48}
    />
  );
  return (
    <article className="socialPostCard" data-has-media={post.photo || post.video ? "true" : undefined}>
      <header className="socialPostMeta">
        {post.author.handle ? (
          // The face is the author's big tap target. The name beside it is the
          // same link for a screen reader, so this one is hidden from it.
          <Link<string> prefetch={false} href={profilePath(post.author.handle)} className="socialPostAvatarLink" tabIndex={-1} aria-hidden="true">
            {avatar}
          </Link>
        ) : avatar}
        <div className="socialPostMeta__who">
          <p className="socialPostMeta__line">
            <strong>
              {post.author.handle ? (
                <Link<string> data-pressable prefetch={false} href={profilePath(post.author.handle)}>
                  @{post.author.handle}
                </Link>
              ) : HIDDEN_NAME_AUTHOR_LABEL}
            </strong>
            {exactVenueId && venueName ? (
              <>
                {review ? " rated " : " at "}
                <strong>
                  <Link<string> prefetch={false} href={`/pubs/${encodeURIComponent(exactVenueId)}` as Route}>{venueName}</Link>
                </strong>
              </>
            ) : null}
            {mates.length > 0 ? (
              <>
                {" with "}
                {mates.map((handle, index) => (
                  <Fragment key={handle}>
                    {index > 0 ? (index === mates.length - 1 ? " and " : ", ") : null}
                    <strong><Link<string> data-pressable prefetch={false} href={profilePath(handle)}>@{handle}</Link></strong>
                  </Fragment>
                ))}
              </>
            ) : null}
          </p>
          {post.nameHidden ? (
            <span className="socialPostMeta__hidden">
              {post.ownedByViewer ? HIDDEN_NAME_OWN_LINE : HIDDEN_NAME_READER_LINE}
            </span>
          ) : null}
          {area || price || review ? (
            <span className="socialPostMeta__place">
              {area ? area.name : null}
              {area && (price || review) ? <span aria-hidden="true"> · </span> : null}
              {/* A star review, out of 5. It is not the 0-10 ranking score, so it never takes the score disc. */}
              {review ? (
                <span className="socialPostRating" role="img" aria-label={`${post.author.handle ? `@${post.author.handle}` : HIDDEN_NAME_AUTHOR_LABEL} scored ${venueName ?? "this pub"} ${formatSocialReviewRating(review.rating)} out of 5`}>
                  {formatSocialReviewRating(review.rating)} / 5
                </span>
              ) : null}
              {review && price ? <span aria-hidden="true"> · </span> : null}
              {price && exactVenueId ? (
                <PriceBadge
                  size="compact"
                  className="socialPostMeta__price"
                  band={price.estimated ? null : priceBand(price.priceGbp, priceBandAreaForVenue(exactVenueId))}
                >
                  {formatGbp(price.priceGbp)}
                </PriceBadge>
              ) : null}
            </span>
          ) : null}
        </div>
      </header>
      {post.kind === "feature_request" ? (
        <p className="socialPostKind">Feature request</p>
      ) : null}
      <PostMedia post={post} onOpenVideo={onOpenVideo} onPhotoCheer={interactive ? () => reactionRef.current?.cheer() : undefined} />
      {post.body ? <p className="socialPostBody">{review ? <><b>Notes:</b> {post.body}</> : post.body}</p> : null}
      <PostTags hashtags={post.hashtags} />
      <PostActionRow post={post} interactive={interactive} reactionRef={reactionRef} planHref={exactVenueId ? venueMapUrl(exactVenueId) : undefined} />
      <p className="socialPostMeta__context">
        {when ? <time dateTime={post.createdAt}>{when}</time> : null}
        <span className="socialPostAudience">{audience}</span>
        {post.editedAt ? <span className="socialPostEdited">Edited</span> : null}
      </p>
      {lane ? <PostWhy lane={lane} post={post} areaName={area?.name ?? null} /> : null}
      {editor}
    </article>
  );
}
