"use client";

import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import type SocialMediaTiles from "@/components/social/SocialMediaTiles";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import type { SocialPostDTO } from "@/lib/socialPosts";

export default function PubSocialPosts({ venueId }: { venueId: string }) {
  const { user, accountRevision } = useAuth();
  if (!user) return null;
  return <TaggedPosts key={`${user.id}:${accountRevision}:${venueId}`} venueId={venueId} />;
}

function TaggedPosts({ venueId }: { venueId: string }) {
  const [tagged, setTagged] = useState<{ posts: SocialPostDTO[]; Tiles: typeof SocialMediaTiles } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void authedActionFetch(`/api/social/posts?${new URLSearchParams({ venue: venueId })}`, {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    }, { requiresIdentity: true }).then(async (response) => {
      if (!response.ok) {
        discardBody(response);
        return;
      }
      const data = await response.json() as { posts?: unknown };
      if (controller.signal.aborted || !Array.isArray(data.posts) || data.posts.length === 0) return;
      // Most pubs have no tagged posts, so the tiles download only for one that does.
      const { default: Tiles } = await import("@/components/social/SocialMediaTiles");
      if (!controller.signal.aborted) setTagged({ posts: data.posts as SocialPostDTO[], Tiles });
    }).catch(() => {});
    return () => controller.abort();
  }, [venueId]);

  if (!tagged) return null;

  return (
    <section className="pubPage__section pubPage__socialPosts" aria-labelledby="pub-social-posts-title">
      <h2 id="pub-social-posts-title">Tagged here</h2>
      <tagged.Tiles posts={tagged.posts} layout="strip" />
    </section>
  );
}
