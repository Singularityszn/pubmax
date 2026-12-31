import type { Route } from "next";

const POST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POST_PATH = "/social?post=";

export function isSocialPostId(value: unknown): value is string {
  return typeof value === "string" && POST_ID.test(value);
}

/** `town` is a gallery post opened from Across town, so the page can say why it was there. */
const PAGE_VIEWS = ["gallery", "town"] as const;
export type SocialPostView = "shared" | (typeof PAGE_VIEWS)[number];

export function isSocialPostPageView(value: unknown): value is (typeof PAGE_VIEWS)[number] {
  return PAGE_VIEWS.some((view) => view === value);
}

export function socialPostPermalink(postId: string, view: SocialPostView = "shared"): Route {
  const path = `${POST_PATH}${encodeURIComponent(postId)}`;
  return (view === "shared" ? path : `${path}&view=${view}`) as Route;
}

export function safeSocialPostPermalink(path: string): Route | null {
  if (!path.startsWith(POST_PATH)) return null;
  const view = PAGE_VIEWS.find((item) => path.endsWith(`&view=${item}`));
  const postId = path.slice(POST_PATH.length, view ? -`&view=${view}`.length : undefined);
  return isSocialPostId(postId) ? socialPostPermalink(postId, view) : null;
}
