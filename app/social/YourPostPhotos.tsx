"use client";

import { useState } from "react";

import SocialMediaReview from "@/components/social/SocialMediaReview";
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
  return (
    <div className="yourPostPhotos" data-count={extraPhotos.length + Number(!!photo)}>
      {photo && (photo.moderationState && photo.moderationState !== "approved"
        ? <SocialMediaReview tile />
        : <Photo key={photo.mediaId} src={`/api/social/media/${photo.mediaId}`} alt={photo.altText} />)}
      {extraPhotos.map(extra => extra.moderationState !== "approved"
        ? <SocialMediaReview key={extra.mediaId} tile />
        : <Photo key={extra.mediaId} src={extra.url} alt={extra.altText} />)}
    </div>
  );
}
