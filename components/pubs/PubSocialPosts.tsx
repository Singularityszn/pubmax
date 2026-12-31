"use client";

import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import SocialMediaTiles from "@/components/social/SocialMediaTiles";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import type { SocialPostDTO } from "@/lib/socialPosts";

export default function PubSocialPosts({ venueId }: { venueId: string }) {
  const { user, accountRevision } = useAuth();
  if (!user) return null;
  return <TaggedPosts key={`${user.id}:${accountRevision}:${venueId}`} venueId={venueId} />;
}

function TaggedPosts({ venueId }: { venueId: string }) {
  const [posts, setPosts] = useState<SocialPostDTO[]>([]);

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
      if (!controller.signal.aborted && Array.isArray(data.posts)) setPosts(data.posts as SocialPostDTO[]);
    }).catch(() => {});
    return () => controller.abort();
  }, [venueId]);

  if (posts.length === 0) return null;

  return (
    <section className="pubPage__section pubPage__socialPosts" aria-labelledby="pub-social-posts-title">
      <h2 id="pub-social-posts-title">Tagged here</h2>
      <SocialMediaTiles posts={posts} layout="strip" />
    </section>
  );
}
