"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";
import { storyAssetPath, type SocialStory } from "@/lib/socialStories";

export default function StoryPlayback({ story, playing, muted, onReady, onEnd, onError, onProgress, onAutoplayRefused }: {
  story: SocialStory;
  playing: boolean;
  muted: boolean;
  onReady: () => void;
  onEnd: () => void;
  onError: () => void;
  onProgress: (value: number) => void;
  onAutoplayRefused: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (playing) void element.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "NotAllowedError") onAutoplayRefused();
    });
    else element.pause();
  }, [playing, onAutoplayRefused]);

  if (story.state === "rejected") return null;
  const src = storyAssetPath(story.id);
  if (story.kind === "photo") return <Image unoptimized loading="eager" width={480} height={853} className="storyViewer__media" src={src} alt={story.caption ? "" : "Story photo"}
    onLoad={onReady} onError={onError} />;

  return <video ref={video} className="storyViewer__media" muted={muted} playsInline preload="auto" src={src}
    aria-label={story.caption || "Story video"} onLoadedData={onReady} onEnded={onEnd} onError={onError}
    onTimeUpdate={(event) => {
      const { currentTime, duration } = event.currentTarget;
      if (Number.isFinite(duration) && duration > 0) onProgress(currentTime / duration);
    }} />;
}
