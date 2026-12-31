import Link from "next/link";
import { Images, Play } from "lucide-react";

import HandleAvatar from "@/components/profile/HandleAvatar";
import { currencyForVenueId, formatMoney } from "@/lib/formatGbp";
import { ICON_SIZE } from "@/lib/iconScale";
import { HIDDEN_NAME_AUTHOR_LABEL } from "@/lib/socialHiddenName";
import { socialPostPermalink } from "@/lib/socialPostPermalink";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { socialTextTone } from "@/lib/socialTextCard";
import SocialMediaReview from "./SocialMediaReview";

import styles from "./SocialMediaTiles.module.css";
import "./socialTextTone.css";

/** The pub and what the pint cost there. An unprojected pub is never named. */
function tilePlace(post: SocialPostDTO): string | null {
  if (!post.venueProjected || !post.venueName) return null;
  const price = post.venueId && post.pintPrice ? formatMoney(post.pintPrice.priceGbp, currencyForVenueId(post.venueId)) : null;
  return price ? `${price} at ${post.venueName}` : post.venueName;
}

/** Who posted and from which pub, over the foot of a tall tile. */
function TileAuthor({ post, caption }: { post: SocialPostDTO; caption: string | null }) {
  const name = post.author.handle ?? HIDDEN_NAME_AUTHOR_LABEL;
  const place = tilePlace(post);
  return (
    <span className={styles.author} aria-hidden="true">
      {caption ? <span className={styles.caption}>{caption}</span> : null}
      {place ? <span className={styles.place}>{place}</span> : null}
      <span className={styles.name}>
        <HandleAvatar handle={name} avatarUrl={post.author.avatarUrl} size={24} className={styles.face} />
        <span>{name}</span>
      </span>
    </span>
  );
}

/** A post with no picture: its words on a colour. */
function TextTile({ post, by, discover }: { post: SocialPostDTO; by: string; discover: boolean }) {
  const words = post.body || post.venueName || "Post";
  return (
    <Link<string> href={socialPostPermalink(post.id, discover ? "town" : "gallery")} prefetch={false} className={`${styles.tile} ${styles.textTile} socialTextTone`}
      data-tone={socialTextTone(post.id)} aria-label={[`${by}${words}`, discover ? tilePlace(post) : null].filter(Boolean).join(", ")}>
      <span className={styles.words} aria-hidden="true">{words}</span>
      {discover ? <TileAuthor post={post} caption={null} /> : null}
    </Link>
  );
}

/**
 * Posts as pictures. `grid` is a profile's three columns, `strip` one
 * row to swipe, and `discover` tall tiles that each name their author.
 */
export default function SocialMediaTiles({
  posts,
  layout = "grid",
}: {
  posts: readonly SocialPostDTO[];
  layout?: "grid" | "strip" | "discover";
}) {
  const discover = layout === "discover";
  return (
    <ul className={styles[layout]}>
      {posts.map((post) => {
        const extra = post.extraPhotos?.find((item) => item.moderationState === "approved");
        const by = discover ? `${post.author.handle ? `@${post.author.handle}` : HIDDEN_NAME_AUTHOR_LABEL}: ` : "";
        if (!post.photo && !post.video && !extra) {
          // The grid shows every post, so its count matches the profile's.
          if (layout === "strip") return null;
          return <li key={post.id}><TextTile post={post} by={by} discover={discover} /></li>;
        }
        const primaryHeld = post.photo?.moderationState !== undefined && post.photo.moderationState !== "approved";
        const photo = post.photo && !primaryHeld ? `/api/social/media/${post.photo.mediaId}` : extra?.url;
        const source = post.video ? post.video.posterUrl : photo;
        const label = post.body || (photo === extra?.url ? extra?.altText : post.photo?.altText) || "Open video";
        const mediaHeld = post.moderationState !== "approved" || (!post.video && !photo);
        return (
          <li key={post.id}>
            <Link<string> href={socialPostPermalink(post.id, discover ? "town" : "gallery")} prefetch={false} className={styles.tile} aria-label={[`${by}${label}`, discover ? tilePlace(post) : null].filter(Boolean).join(", ")}>
              {mediaHeld ? <SocialMediaReview tile kind={post.video ? "Video" : "Photo"} /> : source ? (
                // eslint-disable-next-line @next/next/no-img-element -- the same-origin route checks the reader on every request.
                <img src={source} alt="" loading="lazy" decoding="async" />
              ) : null}
              {mediaHeld ? null : post.video ? <Play className={styles.mark} size={ICON_SIZE.control} aria-hidden="true" />
                : post.photo && post.extraPhotos?.length ? <Images className={styles.mark} size={ICON_SIZE.control} aria-hidden="true" /> : null}
              {discover && !mediaHeld ? <TileAuthor post={post} caption={post.body} /> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
