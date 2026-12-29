"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { CalendarPlus, Star } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { Fragment, useRef, type ReactNode, type Ref } from "react";

import HandleAvatar from "@/components/profile/HandleAvatar";
import SocialPostActions, { type SocialPostReactionActions } from "@/components/social/SocialPostActions";
import SocialMediaReview from "@/components/social/SocialMediaReview";
import SocialPostMedia, { socialPostHasMedia } from "@/components/social/SocialPostMedia";
import SocialPostThreadLead from "@/components/social/SocialPostThreadLead";
import SocialPubTicket from "@/components/social/SocialPubTicket";
import { profilePath } from "@/lib/appLink";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { tryGetNightArea, type NightArea } from "@/lib/nightAreas";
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

import "./socialPostCard.css";

// ONE POST CARD, read on /social and on a profile's Posts section. It lives
// here rather than inside the Social page so a profile can show a post without
// loading the whole Social page. Editing is the page's business, so the
// composer rides in through `editor` and this card never imports it.
//
// THE ORDER IS FIXED: who, when and where, the picture with its pub ticket,
// the reactions, the words, then the ways on. A post with no picture puts its
// words and ticket above the reactions. A score shows once: on the picture, or
// beside the name when there is none.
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
function PostActionRow({ post, interactive, reactionRef, previewComment, caption }: {
  caption: ReactNode;
  previewComment: boolean;
  post: SocialPostCardPost;
  interactive: boolean;
  reactionRef: Ref<SocialPostReactionActions>;
}) {
  return interactive ? (
    <SocialPostActions caption={caption} previewComment={previewComment} postId={post.id} reactionRef={reactionRef} commentsLocked={post.commentPolicy === "locked"}
      shareable={post.visibility !== "private" && (!post.moderationState || post.moderationState === "approved")}
      thread={<SocialPostThreadLead post={post} />} />
  ) : caption;
}

/** Who posted, about which pub and with whom, then when, where and who can see it. */
function PostHeader({ post, area, venueId, venueName, score }: {
  post: SocialPostCardPost;
  area: NightArea | null;
  venueId: string | null;
  venueName: string | null;
  score: ReactNode;
}) {
  const when = relativeTime(post.createdAt);
  const mates = [...new Set([...(post.tags ?? []), ...(post.photo?.tags ?? [])].map((tag) => tag.handle))];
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
    <header className="socialPostMeta">
      {post.author.handle ? (
        // The name beside the face is the same link for a screen reader.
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
          {venueId && venueName ? (
            <>
              {post.review ? " ranked " : " at "}
              <strong>
                <Link<string> prefetch={false} href={`/pubs/${encodeURIComponent(venueId)}` as Route}>{venueName}</Link>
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
        <p className="socialPostMeta__context">
          {when ? <time dateTime={post.createdAt}>{when}</time> : null}
          {area ? <span>{area.name}</span> : null}
          <span className="socialPostAudience">{audience}</span>
          {post.editedAt ? <span className="socialPostEdited">Edited</span> : null}
        </p>
      </div>
      {score}
    </header>
  );
}

export default function SocialPostCard({ post, lane, editor = null, interactive = false, onOpenVideo }: { post: SocialPostCardPost; lane?: SocialPostLane; editor?: ReactNode; interactive?: boolean; onOpenVideo?: (postId: string, opener: HTMLButtonElement) => void }) {
  const reactionRef = useRef<SocialPostReactionActions>(null);
  const area = tryGetNightArea(post.area);
  const exactVenueId = post.venueProjected ? post.venueId ?? null : null;
  const venueName = exactVenueId ? post.venueName ?? null : null;
  const publicScore = lane === "following" && post.visibility === "public" && post.moderationState === "approved" && !post.nameHidden;
  const review = exactVenueId || publicScore ? post.review : null;
  const hasMedia = socialPostHasMedia(post);
  const planHref = exactVenueId && !isNationalBaseVenueId(exactVenueId)
    ? cityAwareMapPath(cityIdFromVenueId(exactVenueId), new URLSearchParams({ mode: "build", plan: "1", pubs: exactVenueId })) : null;
  const score = review ? (
    <span className="socialPostScore" role="img" aria-label={`${post.author.handle ? `@${post.author.handle}` : HIDDEN_NAME_AUTHOR_LABEL} scored ${venueName ?? "this pub"} ${formatSocialReviewRating(review.rating)} out of 5`}>
      {lane ? <Star size={ICON_SIZE.meta} fill="currentColor" aria-hidden="true" /> : null}{formatSocialReviewRating(review.rating)}
    </span>
  ) : null;
  const ticket = exactVenueId && venueName ? <SocialPubTicket post={post} onMedia={hasMedia} /> : null;
  const words = (
    <>
      {post.body ? <p className="socialPostBody">{post.body}</p> : null}
      <PostTags hashtags={post.hashtags} />
    </>
  );
  const actions = <PostActionRow caption={hasMedia ? words : null} previewComment={Boolean(lane)} post={post} interactive={interactive} reactionRef={reactionRef} />;
  return (
    <article className="socialPostCard" data-has-media={hasMedia ? "true" : undefined}>
      <PostHeader post={post} area={area} venueId={exactVenueId} venueName={venueName} score={hasMedia ? null : score} />
      {post.kind === "feature_request" ? (
        <p className="socialPostKind">Feature request</p>
      ) : null}
      <SocialPostMedia post={post} score={score} ticket={ticket} onOpenVideo={onOpenVideo} onPhotoCheer={interactive ? () => reactionRef.current?.cheer() : undefined} />
      {post.video && post.moderationState !== undefined && post.moderationState !== "approved" ? <SocialMediaReview kind="Video" /> : null}
      {hasMedia ? actions : <>{words}{ticket}{actions}</>}
      {interactive ? (
        <div className="socialPostOnward">
          <button type="button" aria-haspopup="dialog" onClick={(event) => reactionRef.current?.openComments(event.currentTarget)}>View comments</button>
          {planHref ? <Link<string> prefetch={false} href={planHref}><CalendarPlus size={ICON_SIZE.inline} aria-hidden="true" /> Plan here</Link> : null}
        </div>
      ) : null}
      {lane ? <PostWhy lane={lane} post={post} areaName={area?.name ?? null} /> : null}
      {editor}
    </article>
  );
}
