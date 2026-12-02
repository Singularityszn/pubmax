import type { Route } from "next";

const POST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POST_PATH = "/social?post=";

export function isSocialPostId(value: unknown): value is string {
  return typeof value === "string" && POST_ID.test(value);
}

export type SocialPostView = "shared" | "gallery";

export function socialPostPermalink(postId: string, view: SocialPostView = "shared"): Route {
  const path = `${POST_PATH}${encodeURIComponent(postId)}`;
  return (view === "gallery" ? `${path}&view=gallery` : path) as Route;
}

export function safeSocialPostPermalink(path: string): Route | null {
  if (!path.startsWith(POST_PATH)) return null;
  const gallery = path.endsWith("&view=gallery");
  const postId = path.slice(POST_PATH.length, gallery ? -"&view=gallery".length : undefined);
  return isSocialPostId(postId) ? socialPostPermalink(postId, gallery ? "gallery" : "shared") : null;
}
