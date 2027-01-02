"use client";

import { ChevronLeft, ChevronRight, Heart } from "lucide-react";
import { useRef, useState, type MouseEventHandler, type ReactNode } from "react";

import SocialMediaReview from "@/components/social/SocialMediaReview";
import type { SocialPostCardPost } from "@/components/social/SocialPostCard";
import SocialPostVideoPlayer from "@/components/social/SocialPostVideoPlayer";
import { prefersReducedMotion } from "@/lib/reducedMotion";

export function socialPostHasMedia(post: SocialPostCardPost): boolean {
  const held = post.moderationState !== undefined && post.moderationState !== "approved";
  return Boolean(post.photo || post.extraPhotos?.length || (post.video && !held));
}

/** A post's photos and clip, one full-width frame at a time, with the score and the price laid over them. */
export default function SocialPostMedia({ post, score, price, onOpenVideo, onPhotoCheer }: {
  post: SocialPostCardPost;
  score: ReactNode;
  price: ReactNode;
  onOpenVideo?: (postId: string, opener: HTMLButtonElement) => void;
  onPhotoCheer?: () => void;
}) {
  const strip = useRef<HTMLUListElement>(null);
  const [index, setIndex] = useState(0);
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
  const count = photos.length + (video ? 1 : 0);
  if (count === 0) return null;

  function show(next: number) {
    const list = strip.current;
    list?.children[next]?.scrollIntoView({
      behavior: prefersReducedMotion() ? "instant" : "smooth", block: "nearest", inline: "start",
    });
  }

  return (
    <>
    <div className="socialPostVisual">
      {/* Safari does not put a scroll box in the tab order, so a strip that scrolls takes focus itself. */}
      <ul
        ref={strip}
        className="socialPostStrip"
        aria-label={photos.length > 1 ? `${photos.length} photos` : undefined}
        tabIndex={count > 1 ? 0 : undefined}
        onScroll={(event) => {
          const { scrollLeft, clientWidth } = event.currentTarget;
          if (clientWidth > 0) setIndex(Math.min(count - 1, Math.max(0, Math.round(scrollLeft / clientWidth))));
        }}
      >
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
      {score}
      {count > 1 ? (
        <>
          <span className="socialPostVisual__count"><span aria-hidden="true">{index + 1} / {count}</span><span className="sr-only">{`Picture ${index + 1} of ${count}`}</span></span>
          <button type="button" className="socialPostVisual__step" data-step="previous" aria-label="Previous picture" disabled={index === 0} onClick={() => show(index - 1)}><ChevronLeft size={20} aria-hidden="true" /></button>
          <button type="button" className="socialPostVisual__step" data-step="next" aria-label="Next picture" disabled={index === count - 1} onClick={() => show(index + 1)}><ChevronRight size={20} aria-hidden="true" /></button>
        </>
      ) : null}
      {price}
      {burst > 0 ? <Heart key={burst} className="socialPostHeartBurst" aria-hidden="true" onAnimationEnd={() => setBurst(0)} /> : null}
    </div>
    {count > 1 ? (
      <div className="socialPostDots" aria-hidden="true">
        {Array.from({ length: count }, (_, dot) => <span key={dot} data-current={dot === index || undefined} />)}
      </div>
    ) : null}
    </>
  );
}
