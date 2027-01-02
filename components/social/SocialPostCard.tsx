"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { CalendarPlus, Ellipsis, MapPin, Star } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { Fragment, useEffect, useRef, useState, type ReactNode, type Ref } from "react";

import PriceBadge from "@/components/PriceBadge";

import HandleAvatar from "@/components/profile/HandleAvatar";
import { DeletePostDialog } from "@/components/social/DeleteOwnPost";
import SocialPostActions, { type SocialPostReactionActions } from "@/components/social/SocialPostActions";
import SocialMediaReview from "@/components/social/SocialMediaReview";
import SocialPostMedia, { socialPostHasMedia } from "@/components/social/SocialPostMedia";
import SocialPostThreadLead from "@/components/social/SocialPostThreadLead";
import SocialPubTicket from "@/components/social/SocialPubTicket";
import { profilePath } from "@/lib/appLink";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { currencyForVenueId, formatMoney } from "@/lib/formatGbp";
import { tryGetNightArea, type NightArea } from "@/lib/nightAreas";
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
import { isSocialTextCard, socialTextTone } from "@/lib/socialTextCard";

import "./socialPostCard.css";
import "./socialTextTone.css";

// ONE POST CARD, read on /social and on a profile's Posts section. It lives
// here rather than inside the Social page so a profile can show a post without
// loading the whole Social page. Editing is the page's business, so the
// composer rides in through `editor` and this card never imports it.
//
// THE ORDER IS A PHOTO APP'S: the face, the name and the pub, the picture edge
// to edge, the reactions, the caption, the comments, then the time. A short
// post with no picture gets a colour card in the picture's place.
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
  "tags" | "mutationVersion" | "ownedByViewer" | "venueId" | "venueName" | "venueProjected" | "pintPrice" | "review" | "video" | "extraPhotos" | "commentPolicy" | "moderationState"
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
      reportInMenu shareable={post.visibility !== "private" && (!post.moderationState || post.moderationState === "approved")}
      thread={<SocialPostThreadLead post={post} />} />
  ) : caption;
}

/** The three dots on a post: why it is here, then delete on your own post or report on somebody else's. */
function PostOptions({ post, why, onReport, onRemoved }: {
  post: SocialPostCardPost;
  why: ReactNode;
  onReport?: (opener: HTMLElement | null) => void;
  onRemoved?: (postId: string) => void;
}) {
  const [deleting, setDeleting] = useState<{ opener: HTMLElement | null } | null>(null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const key = event instanceof KeyboardEvent;
      if (key ? event.key !== "Escape" : ref.current?.contains(event.target as Node)) return;
      setOpen(false);
      if (key) ref.current?.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const version = post.ownedByViewer && onRemoved ? post.mutationVersion : undefined;
  const report = post.ownedByViewer ? undefined : onReport;
  if (!why && !report && version === undefined) return null;
  const choose = (act: (opener: HTMLElement | null) => void) => {
    const summary = ref.current?.querySelector("summary") ?? null;
    setOpen(false);
    summary?.focus();
    act(summary);
  };
  return (
    <>
      <details ref={ref} className="socialPostOptions" open={open} onToggle={(event) => {
        if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
      }}>
        <summary aria-label="Post options"><Ellipsis size={ICON_SIZE.control} aria-hidden="true" /></summary>
        <div className="socialPostOptions__panel">
          {why}
          {report ? <button type="button" onClick={() => choose(report)}>Report this post</button> : null}
          {version === undefined ? null : <button type="button" onClick={() => choose((opener) => setDeleting({ opener }))}>Delete post</button>}
        </div>
      </details>
      {deleting && onRemoved && version !== undefined ? (
        <DeletePostDialog postId={post.id} mutationVersion={version} opener={deleting.opener} onRemoved={onRemoved} onClose={() => setDeleting(null)} />
      ) : null}
    </>
  );
}

/** The face, then who posted and with whom, over the pub. */
function PostHeader({ post, area, venueId, venueName, score, options }: {
  post: SocialPostCardPost;
  area: NightArea | null;
  venueId: string | null;
  venueName: string | null;
  score: ReactNode;
  options: ReactNode;
}) {
  const mates = [...new Set([...(post.tags ?? []), ...(post.photo?.tags ?? [])].map((tag) => tag.handle))];
  const avatar = (
    <HandleAvatar
      handle={post.author.handle ?? HIDDEN_NAME_AUTHOR_LABEL}
      avatarUrl={post.author.avatarUrl}
      className="socialPostAvatar"
      imageClassName="socialPostAvatar"
      size={36}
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
              <Link<string> data-pressable prefetch={false} href={profilePath(post.author.handle)}>{post.author.handle}</Link>
            ) : HIDDEN_NAME_AUTHOR_LABEL}
          </strong>
          {mates.length > 0 ? (
            <>
              {" with "}
              {mates.map((handle, index) => (
                <Fragment key={handle}>
                  {index > 0 ? (index === mates.length - 1 ? " and " : ", ") : null}
                  <strong><Link<string> data-pressable prefetch={false} href={profilePath(handle)}>{handle}</Link></strong>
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
        {venueName || area ? (
          <p className="socialPostMeta__place">
            {venueId && venueName ? (
              <Link<string> prefetch={false} href={`/pubs/${encodeURIComponent(venueId)}` as Route}>{venueName}</Link>
            ) : null}
            {venueName && area ? ", " : null}
            {area?.name}
          </p>
        ) : null}
      </div>
      {score}
      {options}
    </header>
  );
}

/** The way to the pub, on the picture: what the pint cost, or the pub's name if no price was given. */
function PostPrice({ post, venueId, venueName }: { post: SocialPostCardPost; venueId: string | null; venueName: string | null }) {
  const price = post.pintPrice;
  if (!venueId || !venueName) return null;
  if (!price) {
    return (
      <Link<string> prefetch={false} href={`/pubs/${encodeURIComponent(venueId)}` as Route} className="socialPostPrice">
        <MapPin size={ICON_SIZE.inline} aria-hidden="true" /><span>{venueName}</span>
      </Link>
    );
  }
  const currency = currencyForVenueId(venueId);
  const figure = formatMoney(price.priceGbp, currency);
  return (
    <Link<string> prefetch={false} href={`/pubs/${encodeURIComponent(venueId)}` as Route} className="socialPostPrice" aria-label={`${figure} a pint at ${venueName}`}>
      <PriceBadge size="compact" band={price.estimated || currency === "EUR" ? null : priceBand(price.priceGbp, priceBandAreaForVenue(venueId))}>{figure}</PriceBadge>
      a pint
    </Link>
  );
}

function PostScore({ handle, venueName, rating }: { handle: string | null; venueName: string | null; rating: number }) {
  const figure = formatSocialReviewRating(rating);
  return (
    <span className="socialPostScore" role="img" aria-label={`${handle ? `@${handle}` : HIDDEN_NAME_AUTHOR_LABEL} scored ${venueName ?? "this pub"} ${figure} out of 5`}>
      <Star size={ICON_SIZE.meta} fill="currentColor" aria-hidden="true" />{figure}
    </span>
  );
}

/** Where a reader goes next: the comments, or a night at this pub. */
function PostOnward({ venueId, onComments }: { venueId: string | null; onComments: (opener: HTMLButtonElement) => void }) {
  const planHref = venueId && !isNationalBaseVenueId(venueId)
    ? cityAwareMapPath(cityIdFromVenueId(venueId), new URLSearchParams({ mode: "build", plan: "1", pubs: venueId })) : null;
  return (
    <div className="socialPostOnward">
      <button type="button" aria-haspopup="dialog" onClick={(event) => onComments(event.currentTarget)}>View comments</button>
      {planHref ? <Link<string> prefetch={false} href={planHref}><CalendarPlus size={ICON_SIZE.inline} aria-hidden="true" /> Plan a night</Link> : null}
    </div>
  );
}

/** Under the words: when, and who can see it if that is not everybody. */
function PostTime({ post }: { post: SocialPostCardPost }) {
  const when = relativeTime(post.createdAt);
  return (
    <p className="socialPostTime">
      {when ? <time dateTime={post.createdAt}>{when}</time> : null}
      {post.visibility === "public" ? null : <span>{post.visibility === "friends" ? "Friends only" : "Only you"}</span>}
      {post.editedAt ? <span>Edited</span> : null}
    </p>
  );
}

export default function SocialPostCard({ post, lane, editor = null, interactive = false, onOpenVideo, onRemoved }: { post: SocialPostCardPost; lane?: SocialPostLane; editor?: ReactNode; interactive?: boolean; onRemoved?: (postId: string) => void; onOpenVideo?: (postId: string, opener: HTMLButtonElement) => void }) {
  const reactionRef = useRef<SocialPostReactionActions>(null);
  const area = tryGetNightArea(post.area);
  const exactVenueId = post.venueProjected ? post.venueId ?? null : null;
  const venueName = exactVenueId ? post.venueName ?? null : null;
  const publicScore = lane === "following" && post.visibility === "public" && post.moderationState === "approved" && !post.nameHidden;
  const review = exactVenueId || publicScore ? post.review : null;
  const hasMedia = socialPostHasMedia(post);
  const textCard = !hasMedia && isSocialTextCard(post);
  const visual = hasMedia || textCard;
  const score = review ? <PostScore handle={post.author.handle} venueName={venueName} rating={review.rating} /> : null;
  const price = <PostPrice post={post} venueId={exactVenueId} venueName={venueName} />;
  const words = (
    <>
      {post.body && !textCard ? (
        <p className="socialPostBody">{hasMedia ? <><b>{post.author.handle ?? HIDDEN_NAME_AUTHOR_LABEL}</b>{" "}</> : null}{post.body}</p>
      ) : null}
      <PostTags hashtags={post.hashtags} />
    </>
  );
  const actions = <PostActionRow caption={visual ? words : null} previewComment={Boolean(lane)} post={post} interactive={interactive} reactionRef={reactionRef} />;
  return (
    <article className="socialPostCard">
      <PostHeader post={post} area={area} venueId={exactVenueId} venueName={venueName} score={visual ? null : score}
        options={<PostOptions post={post} onRemoved={onRemoved} why={lane ? <PostWhy lane={lane} post={post} areaName={area?.name ?? null} /> : null}
          onReport={interactive ? (opener) => reactionRef.current?.openReport(opener) : undefined} />} />
      {post.kind === "feature_request" ? (
        <p className="socialPostKind">App idea</p>
      ) : null}
      {textCard ? (
        <div className="socialPostVisual socialPostWords socialTextTone" data-tone={socialTextTone(post.id)}>
          <p className="socialPostBody">{post.body}</p>
          {score}
          {price}
        </div>
      ) : (
        <SocialPostMedia post={post} score={score} price={price} onOpenVideo={onOpenVideo} onPhotoCheer={interactive ? () => reactionRef.current?.cheer() : undefined} />
      )}
      {post.video && post.moderationState !== undefined && post.moderationState !== "approved" ? <SocialMediaReview kind="Video" /> : null}
      {visual ? actions : <>{words}<SocialPubTicket post={post} />{actions}</>}
      {interactive ? <PostOnward venueId={exactVenueId} onComments={(opener) => reactionRef.current?.openComments(opener)} /> : null}
      <PostTime post={post} />
      {editor}
    </article>
  );
}
