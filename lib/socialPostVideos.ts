// One video on a Social post: the rules a browser and the server share.
//
export type SocialVideoType = SocialVideoUploadType | "video/webm";

export const SOCIAL_VIDEO_UPLOAD_TYPES = ["video/mp4", "video/quicktime"] as const;
export type SocialVideoUploadType = (typeof SOCIAL_VIDEO_UPLOAD_TYPES)[number];
export const SOCIAL_VIDEO_MAX_BYTES = 45_000_000;
export const SOCIAL_VIDEO_MAX_SECONDS = 60;
export const SOCIAL_VIDEO_FORMAT_ERROR = "Choose an MP4 or MOV with H.264 video. If it has sound, use AAC.";
export const SOCIAL_VIDEO_SIZE_ERROR = "Videos can be up to 45 MB.";
export const SOCIAL_VIDEO_LENGTH_ERROR = "Videos can be up to 60 seconds. Trim it and try again.";

export type SocialVideoReviewState = "held" | "approved" | "rejected";

export type SocialPostVideo = {
  /** Same-origin playback door; it checks the reader on every request. */
  url: string;
  posterUrl?: string;
  contentType: SocialVideoType;
  durationSeconds: number | null;
  /** The author sees held and rejected; everybody else only approved. */
  reviewState: SocialVideoReviewState;
};

export function isSocialVideoUploadType(value: unknown): value is SocialVideoUploadType {
  return value === "video/mp4" || value === "video/quicktime";
}

export function socialVideoPlaybackPath(postId: string): string {
  return `/api/social/videos/${postId}`;
}

export function socialVideoDerivedKeys(uploadId: string) {
  const directory = `social-video/${uploadId}`;
  return { clip: `${directory}/clip.mp4`, poster: `${directory}/poster.jpg` };
}

export function socialVideoSourceUploadId(key: string): string | null {
  return /^social-video\/([a-f0-9-]{36})\/video\.(mp4|mov|webm)$/.exec(key)?.[1] ?? null;
}

/** A duration the server may store, or null when none was given or it is out of range. */
export function parseSocialVideoDuration(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value <= 0 || value > SOCIAL_VIDEO_MAX_SECONDS) return null;
  return Math.max(0.01, Math.round(value * 100) / 100);
}

/** "0:42", "3:05". */
export function formatSocialVideoDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
