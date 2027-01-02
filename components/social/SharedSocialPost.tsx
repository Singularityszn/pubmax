"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { socialLazy } from "@/app/social/SocialLazy";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import ReelsPending from "@/components/social/ReelsPending";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { isSocialPostId, socialPostPermalink, type SocialPostView } from "@/lib/socialPostPermalink";
import type { SocialPostDTO } from "@/lib/socialPosts";
import "@/app/social/social.css";

const SocialPostCard = socialLazy(
  () => import("@/components/social/SocialPostCard"),
  "Post",
  <p role="status">Loading post…</p>,
);

const ReelsViewer = socialLazy(
  () => import("@/components/social/ReelsViewer"),
  "Video",
  <p role="status">Loading video…</p>,
  (state, { opener, onClose }) => <ReelsPending opener={opener} onClose={onClose}>{state}</ReelsPending>,
);

function SharedPostContent({ postId, view }: { postId: string; view: SocialPostView }) {
  const [state, setState] = useState<"loading" | "unavailable" | "error">("loading");
  const [post, setPost] = useState<SocialPostDTO | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [removed, setRemoved] = useState(false);
  const [reelOpener, setReelOpener] = useState<HTMLButtonElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void SocialPostCard.preload();
    void authedActionFetch(`/api/social/posts/${encodeURIComponent(postId)}?view=${view === "shared" ? "shared" : "gallery"}`, {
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
      if (!value.post || !isSocialPostId(postId) || !isSocialPostId(value.post.id) || value.post.id.toLowerCase() !== postId.toLowerCase()) throw new Error();
      if (!controller.signal.aborted) setPost(value.post);
    }).catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
  }, [attempt, postId, view]);

  if (removed) return <p role="status">Post deleted.</p>;
  if (post) return (
    <>
      <SocialPostCard post={post} lane={view === "town" ? "discover" : undefined} interactive onRemoved={() => setRemoved(true)} onOpenVideo={(_, opener) => setReelOpener(opener)} />
      {reelOpener ? <ReelsViewer posts={[post]} startPostId={post.id} opener={reelOpener} onClose={() => setReelOpener(null)} /> : null}
    </>
  );
  if (state === "unavailable") return <p role="status">This post isn&rsquo;t available.</p>;
  if (state === "error") return (
    <div role="alert">
      <p>Couldn&rsquo;t load this post.</p>
      <Button type="button" variant="secondary" onClick={() => { setState("loading"); setAttempt((value) => value + 1); }}>Try again</Button>
    </div>
  );
  return <p role="status">Loading post…</p>;
}

export default function SharedSocialPost({ postId, view = "shared" }: { postId: string; view?: SocialPostView }) {
  const { accountRevision, user } = useAuth();
  const viewer = useViewerSession();
  return (
    <main id="main-content" className="socialPage">
      <div className="socialSharedPost">
        <Link<string> href={view === "town" ? "/social?feed=discover" : "/social"} prefetch={false}>{view === "town" ? "Back to Across town" : "Back to Social"}</Link>
        <h1 className="sr-only">{view === "shared" ? "Shared post" : "Social post"}</h1>
        {viewer.signedOut ? (
          <Link href={`/login?mode=signin&from=${encodeURIComponent(socialPostPermalink(postId, view))}`}>Sign in to view this post</Link>
        ) : viewer.signedIn ? (
          <SharedPostContent key={`${postId}:${view}:${user?.id ?? ""}:${accountRevision}`} postId={postId} view={view} />
        ) : (
          <p role="status">Loading…</p>
        )}
      </div>
    </main>
  );
}
