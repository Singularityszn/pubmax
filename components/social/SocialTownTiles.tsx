import HandleAvatar from "@/components/profile/HandleAvatar";
import { currencyForVenueId, formatMoney } from "@/lib/formatGbp";
import { HIDDEN_NAME_AUTHOR_LABEL } from "@/lib/socialHiddenName";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { hasPicture, SocialTile } from "./SocialMediaTiles";

import styles from "./SocialMediaTiles.module.css";

/** The pub and what the pint cost there. An unprojected pub is never named. */
function tilePlace(post: SocialPostDTO): string | null {
  if (!post.venueProjected || !post.venueName) return null;
  const price = post.venueId && post.pintPrice ? formatMoney(post.pintPrice.priceGbp, currencyForVenueId(post.venueId)) : null;
  return price ? `${price} at ${post.venueName}` : post.venueName;
}

/** Who posted and from which pub, over the foot of a tall tile. */
function TileAuthor({ post, place }: { post: SocialPostDTO; place: string | null }) {
  const name = post.author.handle ?? HIDDEN_NAME_AUTHOR_LABEL;
  // A tile with no picture already shows its words.
  const caption = hasPicture(post) ? post.body : null;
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

/** Across town: tall tiles that each name their author. It is its own file so
    that a pub page, which shows only the strip, does not download it. */
export default function SocialTownTiles({ posts }: { posts: readonly SocialPostDTO[] }) {
  return (
    <ul className={styles.discover}>
      {posts.map((post) => {
        const place = tilePlace(post);
        const by = post.author.handle ? `@${post.author.handle}` : HIDDEN_NAME_AUTHOR_LABEL;
        return (
          <li key={post.id}>
            <SocialTile post={post} view="town" label={(words) => `${by}: ${words}${place ? `, ${place}` : ""}`} foot={<TileAuthor post={post} place={place} />} />
          </li>
        );
      })}
    </ul>
  );
}
