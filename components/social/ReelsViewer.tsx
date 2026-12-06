"use client";

import type { Route } from "next";
import Link from "next/link";
import { Play, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import ReviewStars from "@/components/social/ReviewStars";
import { profilePath } from "@/lib/appLink";
import { prefersReducedMotion } from "@/lib/reducedMotion";
import { HIDDEN_NAME_AUTHOR_LABEL } from "@/lib/socialHiddenName";
import type { SocialPostVideo } from "@/lib/socialPostVideos";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";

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
 * Escape or the close button returns focus to the opener.
 */
export default function ReelsViewer({
  posts,
  startPostId,
  opener,
  onClose,
}: {
  posts: SocialPostDTO[];
  startPostId: string;
  opener: HTMLElement;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [muted, setMuted] = useState(true);
  const [activePostId, setActivePostId] = useState<string | null>(startPostId);
  useDismissOnEscape(true, onClose, dialogRef);

  useEffect(() => {
    closeRef.current?.focus();
    document.getElementById(`reel-${startPostId}`)?.scrollIntoView({ block: "start" });
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
      if (opener.isConnected) opener.focus();
    };
  }, [startPostId, opener]);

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
    <div ref={dialogRef} className="reels" role="dialog" aria-modal="true" aria-label="Reels">
      <div className="reels__chrome">
        <button ref={closeRef} type="button" className="reels__button" onClick={onClose} aria-label="Close reels">
          <X size={24} aria-hidden="true" />
        </button>
        <button type="button" className="reels__button" onClick={() => setMuted((value) => !value)} aria-pressed={!muted} aria-label={muted ? "Sound on" : "Sound off"}>
          {muted ? <VolumeX size={24} aria-hidden="true" /> : <Volume2 size={24} aria-hidden="true" />}
        </button>
      </div>
      <div className="reels__track">
        {posts.map((post) => post.video ? (
          <section key={post.id} id={`reel-${post.id}`} data-post-id={post.id} className="reels__slide" aria-label={`Reel by ${post.author.handle ? `@${post.author.handle}` : HIDDEN_NAME_AUTHOR_LABEL}`}>
            <ReelPlayback video={post.video} active={post.id === activePostId} muted={muted} />
            <div className="reels__caption">
              {post.author.handle ? (
                <Link<string> prefetch={false} href={profilePath(post.author.handle)} className="reels__handle">@{post.author.handle}</Link>
              ) : (
                <span className="reels__handle">{HIDDEN_NAME_AUTHOR_LABEL}</span>
              )}
              {post.venueProjected && post.venueId ? (
                <p className="reels__place">
                  <Link<string> prefetch={false} href={`/pubs/${encodeURIComponent(post.venueId)}` as Route}>{post.venueName ?? "Open venue"}</Link>
                  {post.review ? <ReviewStars rating={post.review.rating} size={14} /> : null}
                </p>
              ) : null}
              {post.body ? <p className="reels__body">{post.body}</p> : null}
            </div>
          </section>
        ) : null)}
      </div>
    </div>,
    document.body,
  );
}
