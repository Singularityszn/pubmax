export const SOCIAL_STORY_CAPTION_MAX = 180;
export const SOCIAL_STORIES_PATH = "/api/social/stories";

export type StoryKind = "photo" | "video";
export type StoryState = "pending" | "approved" | "rejected";
export type StoryAction = "seen" | "hide" | "report" | "delete";

export type SocialStory = {
  id: string;
  authorHandle: string;
  authorName: string | null;
  avatarUrl: string | null;
  kind: StoryKind;
  caption: string;
  venueName: string | null;
  /** Null when the pub has no page to open, or when its id could not be read. */
  venueId: string | null;
  durationSeconds: number | null;
  state: StoryState;
  createdAt: string;
  expiresAt: string;
  owned: boolean;
  seen: boolean;
  /** False when a reply would be refused, because the two are not friends. Read with the list only. */
  canReply?: boolean;
};

export function storyAssetPath(id: string): string {
  return `${SOCIAL_STORIES_PATH}?story=${encodeURIComponent(id)}&asset=media`;
}

export function socialStoryStorageKey(id: string, kind: StoryKind): string {
  return `social-story/${id}/${kind === "video" ? "clip.mp4" : "image.jpg"}`;
}
