import type { Route } from "next";

const POST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isSocialPostId(value: unknown): value is string {
  return typeof value === "string" && POST_ID.test(value);
}

export function socialPostPermalink(postId: string): Route {
  return `/social?post=${encodeURIComponent(postId)}`;
}
