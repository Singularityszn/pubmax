"use client";

import { useState } from "react";

import StoryDialog from "@/components/social/StoryDialog";
import { Button } from "@/components/ui/button";
import type { SocialPostDTO } from "@/lib/socialPosts";

function Photo({ src, alt }: { src: string; alt: string }) {
  const [state, setState] = useState<"preview" | "open" | "failed">("preview");
  const fail = () => setState("failed");
  if (state === "failed") {
    return <button type="button" onClick={() => setState("preview")}>Retry photo</button>;
  }
  return (
    <>
      <button type="button" onClick={() => setState("open")} aria-label={`View photo: ${alt}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- each read checks the current audience */}
        <img loading="lazy" decoding="async" src={src} alt={alt} onError={fail} />
      </button>
      {state === "open" ? (
        <StoryDialog label="Your photo" className="yourPostPhotoViewer" onClose={() => setState("preview")}>
          <Button variant="secondary" data-story-initial-focus="" onClick={() => setState("preview")}>Close</Button>
          {/* eslint-disable-next-line @next/next/no-img-element -- full photo uses the same private route */}
          <img src={src} alt={alt} onError={fail} />
        </StoryDialog>
      ) : null}
    </>
  );
}

export default function YourPostPhotos({ post }: { post: SocialPostDTO }) {
  const { photo, extraPhotos = [] } = post;
  if (!photo && !extraPhotos.length) return null;
  if (post.moderationState !== "approved") return null;
  const cover = photo && (!photo.moderationState || photo.moderationState === "approved")
    ? [{ ...photo, url: `/api/social/media/${photo.mediaId}` }]
    : [];
  const visible = [...cover, ...extraPhotos.filter(extra => extra.moderationState === "approved")];
  const held = extraPhotos.length + Number(!!photo) - visible.length;
  return (
    <div className="yourPostPhotos" data-count={visible.length}>
      {visible.map(item => <Photo key={item.mediaId} src={item.url} alt={item.altText} />)}
      {held > 0 && <p role="status">{held === 1 ? "Photo unpublished." : `${held} unpublished photos.`}</p>}
    </div>
  );
}
