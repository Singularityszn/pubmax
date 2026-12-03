import Link from "next/link";
import { Play } from "lucide-react";

import { socialPostPermalink } from "@/lib/socialPostPermalink";
import type { SocialPostDTO } from "@/lib/socialPosts";
import SocialMediaReview from "./SocialMediaReview";

import styles from "./SocialMediaTiles.module.css";

export default function SocialMediaTiles({
  posts,
  strip = false,
}: {
  posts: readonly SocialPostDTO[];
  strip?: boolean;
}) {
  return (
    <ul className={strip ? styles.strip : styles.grid}>
      {posts.map((post) => {
        if (!post.photo && !post.video) return null;
        const photo = post.photo ? `/api/social/media/${post.photo.mediaId}` : undefined;
        const source = post.video ? post.video.posterUrl : photo;
        const label = post.body || post.photo?.altText || "Open video";
        const mediaHeld = post.moderationState !== "approved";
        return (
          <li key={post.id}>
            <Link<string> href={socialPostPermalink(post.id, "gallery")} prefetch={false} className={styles.tile} aria-label={label}>
              {mediaHeld ? <SocialMediaReview tile kind={post.video ? "Video" : "Photo"} /> : source ? (
                // eslint-disable-next-line @next/next/no-img-element -- the same-origin route checks the reader on every request.
                <img src={source} alt="" loading="lazy" decoding="async" />
              ) : null}
              {post.video && !mediaHeld ? <Play className={styles.play} size={16} aria-hidden="true" /> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
