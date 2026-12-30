import Link from "next/link";

import HandleAvatar from "@/components/profile/HandleAvatar";
import type { SocialPostCardPost } from "@/components/social/SocialPostCard";
import SocialPubTicket from "@/components/social/SocialPubTicket";
import { profilePath } from "@/lib/appLink";
import { relativeTime } from "@/lib/relativeTime";
import { HIDDEN_NAME_AUTHOR_LABEL } from "@/lib/socialHiddenName";

/** What a comment sheet is about: the pub, then the author's own words. */
export default function SocialPostThreadLead({ post }: { post: SocialPostCardPost }) {
  const { handle, avatarUrl } = post.author;
  const when = relativeTime(post.createdAt);
  const face = <HandleAvatar handle={handle ?? HIDDEN_NAME_AUTHOR_LABEL} avatarUrl={avatarUrl} size={40} />;
  return (
    <>
      <SocialPubTicket post={post} />
      <div className="socialPostComment socialPostComment__lead">
        <span className="socialPostComment__face">{face}</span>
        <p className="socialPostComment__text">
          {handle ? <Link<string> prefetch={false} href={profilePath(handle)}>@{handle}</Link> : <strong>{HIDDEN_NAME_AUTHOR_LABEL}</strong>}
          {post.body ? <> {post.body}</> : null}
          {when ? <> <time dateTime={post.createdAt}>{when}</time></> : null}
        </p>
      </div>
    </>
  );
}
