"use client";

import { useId } from "react";

import { formatSocialVideoDuration, SOCIAL_VIDEO_UPLOAD_TYPES } from "@/lib/socialPostVideos";

export default function SocialVideoEditor({
  video,
  previewUrl,
  duration,
  onVideo,
  onDuration,
}: {
  video: File | null;
  previewUrl: string | null;
  duration: number | null;
  onVideo: (video: File | null) => void;
  onDuration: (seconds: number | null) => void;
}) {
  const hintId = useId();
  return (
    <>
      <label className="socialPhotoPicker">
        <span className="socialPhotoCue" aria-hidden="true">+</span>
        <span>{video ? video.name : "Add video"}</span>
        <input
          aria-label="Add video"
          aria-describedby={hintId}
          type="file"
          accept={SOCIAL_VIDEO_UPLOAD_TYPES.join(",")}
          onChange={(event) => onVideo(event.currentTarget.files?.[0] ?? null)}
        />
      </label>
      <p id={hintId} className="socialVideoHint">
        Up to 60 seconds and 45 MB. Your video stays private until we have watched it.
      </p>
      {previewUrl ? (
        <figure className="socialComposerVideoPreview">
          <video
            src={previewUrl}
            muted
            playsInline
            controls
            preload="metadata"
            onLoadedMetadata={(event) => {
              const seconds = event.currentTarget.duration;
              onDuration(Number.isFinite(seconds) ? seconds : null);
            }}
          />
          {duration !== null ? <figcaption>{formatSocialVideoDuration(duration)}</figcaption> : null}
        </figure>
      ) : null}
      {video ? (
        <button type="button" className="socialRemovePhoto" onClick={() => onVideo(null)}>Remove video</button>
      ) : null}
    </>
  );
}

/** Opens the intent, then PUTs the file where it says: Storage, or our own door when keyless. */
