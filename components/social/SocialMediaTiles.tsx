import Link from "next/link";
import { Images, Play } from "lucide-react";
import type { ReactNode } from "react";

import { ICON_SIZE } from "@/lib/iconScale";
import { socialPostPermalink, type SocialPostView } from "@/lib/socialPostPermalink";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { socialTextTone } from "@/lib/socialTextCard";
import SocialMediaReview from "./SocialMediaReview";

import styles from "./SocialMediaTiles.module.css";
import "./socialTextTone.css";

type TileProps = { post: SocialPostDTO; view?: SocialPostView; label?: (words: string) => string; foot?: ReactNode };

const approvedExtra = (post: SocialPostDTO) => post.extraPhotos?.find((item) => item.moderationState === "approved");
export const hasPicture = (post: SocialPostDTO) => Boolean(post.photo || post.video || approvedExtra(post));

/** One post as a picture, or as its words on a colour. */
export function SocialTile({ post, view = "gallery", label = (words) => words, foot }: TileProps) {
  const href = socialPostPermalink(post.id, view);
  if (!hasPicture(post)) {
    const words = post.body || post.venueName || "Post";
    return (
      <Link<string> href={href} prefetch={false} className={`${styles.tile} ${styles.textTile} socialTextTone`}
        data-tone={socialTextTone(post.id)} aria-label={label(words)}>
        <span className={styles.words} aria-hidden="true">{words}</span>
        {foot}
      </Link>
    );
  }
  const extra = approvedExtra(post);
  const primaryHeld = post.photo?.moderationState !== undefined && post.photo.moderationState !== "approved";
  const photo = post.photo && !primaryHeld ? `/api/social/media/${post.photo.mediaId}` : extra?.url;
  const source = post.video ? post.video.posterUrl : photo;
  const words = post.body || (photo === extra?.url ? extra?.altText : post.photo?.altText) || "Open video";
  const mediaHeld = post.moderationState !== "approved" || (!post.video && !photo);
  return (
    <Link<string> href={href} prefetch={false} className={styles.tile} aria-label={label(words)}>
      {mediaHeld ? <SocialMediaReview tile kind={post.video ? "Video" : "Photo"} /> : source ? (
        // eslint-disable-next-line @next/next/no-img-element -- the same-origin route checks the reader on every request.
        <img src={source} alt="" loading="lazy" decoding="async" />
      ) : null}
      {mediaHeld ? null : post.video ? <Play className={styles.mark} size={ICON_SIZE.control} aria-hidden="true" />
        : post.photo && post.extraPhotos?.length ? <Images className={styles.mark} size={ICON_SIZE.control} aria-hidden="true" /> : null}
      {mediaHeld ? null : foot}
    </Link>
  );
}

/** Posts as pictures: a profile's three columns, or one row to swipe. */
export default function SocialMediaTiles({ posts, layout = "grid" }: { posts: readonly SocialPostDTO[]; layout?: "grid" | "strip" }) {
  // The grid shows every post, so its count matches the profile's.
  const shown = layout === "strip" ? posts.filter(hasPicture) : posts;
  return (
    <ul className={styles[layout]}>
      {shown.map((post) => <li key={post.id}><SocialTile post={post} /></li>)}
    </ul>
  );
}
