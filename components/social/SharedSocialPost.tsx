"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { socialLazy } from "@/app/social/SocialLazy";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { ContributionGateDialog } from "@/components/identity/ContributionGateDialog";
import ReelsPending from "@/components/social/ReelsPending";
import SocialPostCard from "@/components/social/SocialPostCard";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { isSocialPostId, socialPostPermalink, type SocialPostView } from "@/lib/socialPostPermalink";
import type { SocialPostDTO } from "@/lib/socialPosts";

const ReelsViewer = socialLazy(
  () => import("@/components/social/ReelsViewer"),
  "Video",
  <p role="status">Loading video…</p>,
  (state, { opener, onClose }) => <ReelsPending opener={opener} onClose={onClose}>{state}</ReelsPending>,
);

function SharedPostContent({ postId, view }: { postId: string; view: SocialPostView }) {
  const [state, setState] = useState<"loading" | "unavailable" | "error" | "adult_check_required">("loading");
  const [post, setPost] = useState<SocialPostDTO | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [reelOpener, setReelOpener] = useState<HTMLButtonElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void authedActionFetch(`/api/social/posts/${encodeURIComponent(postId)}?view=${view}`, {
      cache: "no-store",
      signal: controller.signal,
    }, { requiresIdentity: true }).then(async (response) => {
      if (controller.signal.aborted) return;
      if (response.status === 403) {
        const refusal = await response.json() as { code?: string; details?: { gate?: string } };
        if (!controller.signal.aborted) {
          setState(refusal.code === "SOCIAL_ADULT_VERIFICATION_REQUIRED" && refusal.details?.gate === "adult_check_required"
            ? "adult_check_required" : "unavailable");
        }
        return;
      }
      if ([401, 404].includes(response.status)) {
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

  if (post) return (
    <>
      <SocialPostCard post={post} interactive onOpenVideo={(_, opener) => setReelOpener(opener)} />
      {reelOpener ? <ReelsViewer posts={[post]} startPostId={post.id} opener={reelOpener} onClose={() => setReelOpener(null)} /> : null}
    </>
  );
  if (state === "unavailable") return <p role="status">This post is unavailable.</p>;
  if (state === "adult_check_required") return (
    <ContributionGateDialog
      mode="adult_check_required"
      error={null}
      onClose={() => setState("unavailable")}
      onAsserted={() => { setState("loading"); setAttempt((value) => value + 1); }}
    />
  );
  if (state === "error") return (
    <div role="alert">
      <p>We couldn&rsquo;t load this post.</p>
      <button type="button" onClick={() => { setState("loading"); setAttempt((value) => value + 1); }}>Try again</button>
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
        <Link href="/social" prefetch={false}>Back to Social</Link>
        <h1>{view === "gallery" ? "Social post" : "Shared post"}</h1>
        {viewer.signedOut ? (
          <Link href={`/login?mode=signin&from=${encodeURIComponent(socialPostPermalink(postId, view))}`}>Sign in to view this post</Link>
        ) : viewer.signedIn ? (
          <SharedPostContent key={`${postId}:${view}:${user?.id ?? ""}:${accountRevision}`} postId={postId} view={view} />
        ) : (
          <p role="status">Checking your account…</p>
        )}
      </div>
    </main>
  );
}
