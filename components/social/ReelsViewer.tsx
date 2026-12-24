"use client";

import Link from "next/link";
import { ChevronDown, ChevronUp, Play, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import ReviewStars from "@/components/social/ReviewStars";
import SocialPostActions from "@/components/social/SocialPostActions";
import SocialPostThreadLead from "@/components/social/SocialPostThreadLead";
import SocialPubTicket from "@/components/social/SocialPubTicket";
import { profilePath } from "@/lib/appLink";
import { prefersReducedMotion } from "@/lib/reducedMotion";
import { HIDDEN_NAME_AUTHOR_LABEL } from "@/lib/socialHiddenName";
import type { SocialPostVideo } from "@/lib/socialPostVideos";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";

import "./reels.css";

function ReelPlayback({ video, active, muted }: { video: SocialPostVideo; active: boolean; muted: boolean }) {
  const elementRef = useRef<HTMLVideoElement>(null);
  const pausedByViewer = useRef(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    if (!active) element.pause();
    else if (!pausedByViewer.current && !prefersReducedMotion()) void element.play().catch(() => {});
  }, [active]);

  function toggle() {
    const element = elementRef.current;
    if (!element || !active) return;
    pausedByViewer.current = !element.paused;
    if (pausedByViewer.current) element.pause();
    else void element.play().catch(() => {});
  }

  return (
    <>
      <video
        ref={elementRef}
        src={video.url}
        poster={video.posterUrl}
        muted={muted}
        loop
        playsInline
        preload={active ? "auto" : "none"}
        onPlaying={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => setPlaying(false)}
      />
      <button
        type="button"
        className="reels__playback"
        aria-label={playing ? "Pause video" : "Play video"}
        tabIndex={active ? 0 : -1}
        onClick={toggle}
      >
        {!playing && active ? <Play aria-hidden="true" size={24} /> : null}
      </button>
    </>
  );
}

/**
 * Only the active reel may play. Reduced motion disables automatic playback,
 * and a viewer's pause survives a swipe away and back. Sound starts off.
 * Escape or the close button returns focus to the opener. The last slide says
 * where the reels end, and older posts load only when the reader asks.
 */
export default function ReelsViewer({
  posts,
  startPostId,
  opener,
  onClose,
  more,
}: {
  posts: SocialPostDTO[];
  /** Null opens the first reel, or the empty state when there is none. */
  startPostId: string | null;
  opener: HTMLElement;
  onClose: () => void;
  /** The end slide of a feed. A single shared reel has none. */
  more?: { loading: boolean; failed: boolean; load: (() => void) | null };
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [muted, setMuted] = useState(true);
  const [activePostId, setActivePostId] = useState<string | null>(startPostId ?? posts[0]?.id ?? null);
  const originRef = useRef<HTMLElement | null>(opener);
  useFocusTrap(true, dialogRef, "strict-modal", originRef);
  useDismissOnEscape(true, onClose, dialogRef);
  const slideCount = posts.length + (more ? 1 : 0);
  // Where a smooth scroll is heading, so a second quick press counts from there.
  const heading = useRef<number | null>(null);

  function step(offset: number) {
    const track = dialogRef.current?.querySelector<HTMLElement>(".reels__track");
    if (!track || track.clientHeight === 0) return;
    const current = heading.current ?? Math.round(track.scrollTop / track.clientHeight);
    const next = Math.min(slideCount - 1, Math.max(0, current + offset));
    heading.current = Math.abs(track.scrollTop - next * track.clientHeight) < 2 ? null : next;
    track.scrollTo({ top: next * track.clientHeight, behavior: prefersReducedMotion() ? "instant" : "smooth" });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // The comment sheet is a React child on its own layer, so its keys bubble here too.
    if (!(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target) ||
      event.target.matches("input, select, textarea")) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    step(event.key === "ArrowDown" ? 1 : -1);
  }

  useEffect(() => {
    closeRef.current?.focus();
    if (startPostId) document.getElementById(`reel-${startPostId}`)?.scrollIntoView({ block: "start" });
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, [startPostId]);

  useEffect(() => {
    const container = dialogRef.current;
    if (!container || typeof IntersectionObserver === "undefined") return;
    const slides = [...container.querySelectorAll<HTMLElement>(".reels__slide")];
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.find((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.7);
      if (visible) {
        setActivePostId((visible.target as HTMLElement).dataset.postId ?? null);
        return;
      }
      for (const entry of entries) {
        const postId = (entry.target as HTMLElement).dataset.postId;
        setActivePostId((active) => active === postId ? null : active);
      }
    }, { root: container.querySelector(".reels__track"), threshold: [0, 0.7, 1] });
    for (const slide of slides) observer.observe(slide);
    return () => observer.disconnect();
  }, [posts]);

  // On the body, so no transformed ancestor in the feed can trap the layer
  // under the page chrome.
  return createPortal(
    <div ref={dialogRef} className="reels" role="dialog" aria-modal="true" aria-label="Reels" onKeyDown={onKeyDown}>
      <div className="reels__chrome">
        <button ref={closeRef} type="button" className="reels__button" onClick={onClose} aria-label="Close reels">
          <X size={24} aria-hidden="true" />
        </button>
        {posts.length > 0 ? (
          <button type="button" className="reels__button" onClick={() => setMuted((value) => !value)} aria-pressed={!muted} aria-label={muted ? "Sound on" : "Sound off"}>
            {muted ? <VolumeX size={24} aria-hidden="true" /> : <Volume2 size={24} aria-hidden="true" />}
          </button>
        ) : null}
        {slideCount > 1 ? (
          <div className="reels__steps">
            <button type="button" className="reels__button" aria-label="Previous reel" onClick={() => step(-1)}><ChevronUp size={24} aria-hidden="true" /></button>
            <button type="button" className="reels__button" aria-label="Next reel" onClick={() => step(1)}><ChevronDown size={24} aria-hidden="true" /></button>
          </div>
        ) : null}
      </div>
      <div
        className="reels__track"
        onPointerDown={() => { heading.current = null; }}
        onWheel={() => { heading.current = null; }}
        onScroll={({ currentTarget: track }) => {
          if (heading.current !== null && Math.abs(track.scrollTop - heading.current * track.clientHeight) < 2) heading.current = null;
        }}
      >
        {posts.map((post) => post.video ? (
          <section key={post.id} id={`reel-${post.id}`} data-post-id={post.id} className="reels__slide" aria-label={`Reel by ${post.author.handle ? `@${post.author.handle}` : HIDDEN_NAME_AUTHOR_LABEL}`}>
            <ReelPlayback video={post.video} active={post.id === activePostId} muted={muted} />
            <div className="reels__caption">
              {post.author.handle ? (
                <Link<string> prefetch={false} href={profilePath(post.author.handle)} className="reels__handle">@{post.author.handle}</Link>
              ) : (
                <span className="reels__handle">{HIDDEN_NAME_AUTHOR_LABEL}</span>
              )}
              {post.venueProjected && post.venueId && post.review ? (
                <p className="reels__place"><ReviewStars rating={post.review.rating} size={14} /></p>
              ) : null}
              {post.body ? <p className="reels__body">{post.body}</p> : null}
              <SocialPubTicket post={post} onMedia />
            </div>
            <div className="reels__actions">
              <SocialPostActions postId={post.id} commentsLocked={post.commentPolicy === "locked"}
                shareable={post.visibility !== "private" && (!post.moderationState || post.moderationState === "approved")}
                thread={<SocialPostThreadLead post={post} />} />
            </div>
          </section>
        ) : null)}
        {more ? (
          <section className="reels__slide reels__end" aria-label="End of reels">
            <div role="status">
              <h2>{posts.length === 0 ? "No reels here yet" : "That is every reel so far"}</h2>
              <p>{more.loading ? "Looking further back…" : more.failed ? "Older posts could not load." : more.load
                ? "Older posts in this feed may have more."
                : "A post with a video shows up here."}</p>
            </div>
            {more.load ? <button type="button" disabled={more.loading} onClick={more.load}>{more.failed ? "Try again" : "Look further back"}</button> : null}
          </section>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
