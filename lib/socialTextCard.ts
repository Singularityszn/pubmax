import type { SocialPostDTO } from "@/lib/socialPosts";

const TEXT_CARD_MAX = 180;
const TONES = 4;

/** A short post with no picture takes a colour card in the picture's place. */
export function isSocialTextCard(post: Pick<SocialPostDTO, "kind" | "body"> & { photo?: unknown; video?: unknown; extraPhotos?: readonly unknown[] }): boolean {
  return post.kind === "standard" && post.body.length > 0 && post.body.length <= TEXT_CARD_MAX && post.body.split("\n").length <= 5 &&
    !post.photo && !post.video && !post.extraPhotos?.length;
}

/** The same post keeps the same colour on every screen. */
export function socialTextTone(id: string): number {
  let sum = 0;
  for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
  return sum % TONES;
}
