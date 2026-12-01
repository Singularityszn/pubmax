"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SocialPostCard from "@/components/social/SocialPostCard";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { socialPostPermalink } from "@/lib/socialPostPermalink";
import type { SocialPostDTO } from "@/lib/socialPosts";

function SharedPostContent({ postId }: { postId: string }) {
  const [state, setState] = useState<"loading" | "unavailable" | "error">("loading");
  const [post, setPost] = useState<SocialPostDTO | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void authedActionFetch(`/api/social/posts/${encodeURIComponent(postId)}?view=shared`, {
      cache: "no-store",
      signal: controller.signal,
    }, { requiresIdentity: true }).then(async (response) => {
      if (controller.signal.aborted) return;
      if ([401, 403, 404].includes(response.status)) {
        discardBody(response);
        setState("unavailable");
        return;
      }
      if (!response.ok) {
        discardBody(response);
        throw new Error();
      }
      const value = await response.json() as { post?: SocialPostDTO };
      if (!value.post || value.post.id !== postId) throw new Error();
      if (!controller.signal.aborted) setPost(value.post);
    }).catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
  }, [attempt, postId]);

  if (post) return <SocialPostCard post={post} interactive />;
  if (state === "unavailable") return <p role="status">This post is unavailable.</p>;
  if (state === "error") return (
    <div role="alert">
      <p>We couldn&rsquo;t load this post.</p>
      <button type="button" onClick={() => { setState("loading"); setAttempt((value) => value + 1); }}>Try again</button>
    </div>
  );
  return <p role="status">Loading post…</p>;
}

export default function SharedSocialPost({ postId }: { postId: string }) {
  const { accountRevision, user } = useAuth();
  const viewer = useViewerSession();
  return (
    <main id="main-content" className="socialPage">
      <div className="socialSharedPost">
        <Link href="/social" prefetch={false}>Back to Social</Link>
        <h1>Shared post</h1>
        {viewer.signedOut ? (
          <Link href={`/login?mode=signin&from=${encodeURIComponent(socialPostPermalink(postId))}`}>Sign in to view this post</Link>
        ) : viewer.signedIn ? (
          <SharedPostContent key={`${postId}:${user?.id ?? ""}:${accountRevision}`} postId={postId} />
        ) : (
          <p role="status">Checking your account…</p>
        )}
      </div>
    </main>
  );
}
