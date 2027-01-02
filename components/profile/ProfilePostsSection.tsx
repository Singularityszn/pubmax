"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import SocialPostCard from "@/components/social/SocialPostCard";
import SocialMediaTiles from "@/components/social/SocialMediaTiles";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import EmptyState from "@/components/ui/empty-state";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import type { SocialPostDTO } from "@/lib/socialPosts";

import "@/app/social/social.css";

// A PERSON'S POSTS, ON THEIR PROFILE. The Social posts they wrote, read
// through `GET /api/social/posts?author=`, which checks the profile and each
// post's audience. This section sits beside the Pint Drop timeline.
//
// It speaks only when it has something true to say. A reader Social does not
// admit (signed out, not yet 18-checked, Social closed) sees nothing here,
// because the boundary is /social's to explain, not a profile's.

type LoadState = "loading" | "ready" | "hidden" | "error";

type PostPage = { posts: SocialPostDTO[]; nextCursor: string | null; totalCount: number | null };

function readPage(value: unknown): PostPage | null {
  if (!value || typeof value !== "object") return null;
  const page = value as { posts?: unknown; nextCursor?: unknown; totalCount?: unknown };
  if (!Array.isArray(page.posts)) return null;
  const nextCursor = typeof page.nextCursor === "string" ? page.nextCursor : null;
  const totalCount = typeof page.totalCount === "number" && Number.isSafeInteger(page.totalCount) && page.totalCount >= 0
    ? page.totalCount : null;
  return { posts: page.posts as SocialPostDTO[], nextCursor, totalCount };
}

function authorHref(handle: string, cursor: string | null): string {
  const params = new URLSearchParams({ author: handle, limit: "20" });
  if (cursor) params.set("cursor", cursor);
  return `/api/social/posts?${params.toString()}`;
}

type Props = { authorHandle: string; isOwn: boolean; onCountChange: (count: number | null) => void };

export default function ProfilePostsSection(props: Props) {
  const { user, accountRevision } = useAuth();
  if (!user) return null;
  return <ProfilePosts key={`${user.id}:${accountRevision}:${props.authorHandle}`} {...props} />;
}

function ProfilePosts({ authorHandle, isOwn, onCountChange }: Props) {
  const [state, setState] = useState<LoadState>("loading");
  const [posts, setPosts] = useState<SocialPostDTO[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const requestId = useRef(0);
  const total = useRef<number | null>(null);
  const more = useRef<AbortController | null>(null);
  const [view, setView] = useState("grid");

  const load = useCallback(async (cursor: string | null, signal: AbortSignal): Promise<PostPage | "hidden"> => {
    const response = await authedActionFetch(authorHref(authorHandle, cursor), {
      cache: "no-store",
      credentials: "same-origin",
      signal,
    }, { requiresIdentity: true });
    // 401 and 403 are Social's own door: not this section's to explain.
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      discardBody(response);
      return "hidden";
    }
    if (!response.ok) {
      discardBody(response);
      throw new Error("Posts unavailable");
    }
    const page = readPage(await response.json());
    if (!page) throw new Error("Posts malformed");
    return page;
  }, [authorHandle]);

  useEffect(() => {
    const id = ++requestId.current;
    const controller = new AbortController();
    onCountChange(null);
    load(null, controller.signal)
      .then((page) => {
        if (requestId.current !== id) return;
        if (page === "hidden") {
          setState("hidden");
          return;
        }
        setPosts(page.posts);
        setNextCursor(page.nextCursor);
        total.current = page.totalCount;
        onCountChange(page.totalCount);
        setState("ready");
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (requestId.current === id) {
          setState("error");
        }
      });
    return () => {
      requestId.current += 1;
      controller.abort();
      more.current?.abort();
    };
  }, [attempt, load, onCountChange]);

  const loadMore = useCallback(() => {
    if (!nextCursor || loadingMore) return;
    const id = requestId.current;
    setLoadingMore(true);
    const controller = new AbortController();
    more.current = controller;
    load(nextCursor, controller.signal)
      .then((page) => {
        if (requestId.current !== id) return;
        if (page === "hidden") {
          onCountChange(null);
          setState("hidden");
          return;
        }
        setPosts((current) => {
          const seen = new Set(current.map((post) => post.id));
          return [...current, ...page.posts.filter((post) => !seen.has(post.id))];
        });
        setNextCursor(page.nextCursor);
      })
      .catch(() => {
        if (requestId.current === id) {
          onCountChange(null);
          setState("error");
        }
      })
      .finally(() => {
        if (requestId.current !== id) return;
        more.current = null;
        setLoadingMore(false);
      });
  }, [load, loadingMore, nextCursor, onCountChange]);

  const removePost = useCallback((postId: string) => {
    const left = posts.filter((post) => post.id !== postId);
    setPosts(left);
    if (left.length === 0 && nextCursor) {
      setState("loading");
      setAttempt((value) => value + 1);
      return;
    }
    if (total.current !== null) total.current -= 1;
    onCountChange(total.current);
  }, [posts, nextCursor, onCountChange]);

  if (state === "hidden") return null;
  const hasMedia = posts.some((post) => post.photo || post.video || post.extraPhotos?.some((photo) => photo.moderationState === "approved"));
  const postList = (
    <div className="socialPostList">
      {posts.map((post) => <SocialPostCard key={post.id} post={post} interactive onRemoved={removePost} />)}
    </div>
  );

  return (
    <section id="posts" className="profilePosts" aria-labelledby="profile-posts-title" aria-busy={state === "loading" || loadingMore}>
      <h2 id="profile-posts-title">Posts</h2>
      {state === "loading" ? (
        <p role="status">Loading posts…</p>
      ) : state === "error" ? (
        <div role="alert">
          <EmptyState
            title="Couldn't load posts."
            action={
              <button type="button" onClick={() => { setState("loading"); setAttempt((value) => value + 1); }}>
                Try again
              </button>
            }
          />
        </div>
      ) : posts.length === 0 ? (
        <div role="status">
          <EmptyState
            title={isOwn ? "No posts yet." : `No posts from @${authorHandle} yet.`}
          />
        </div>
      ) : (
        <div className="socialPostList">
          {hasMedia ? (
            <Tabs value={view} onValueChange={setView} className="profilePostsViews">
              <TabsList aria-label="Posts view">
                <TabsTrigger value="grid" className="min-h-[var(--control-height)]!">Grid</TabsTrigger>
                <TabsTrigger value="list" className="min-h-[var(--control-height)]!">List</TabsTrigger>
              </TabsList>
              <TabsContent value="grid"><SocialMediaTiles posts={posts} /></TabsContent>
              <TabsContent value="list">{postList}</TabsContent>
            </Tabs>
          ) : postList}
          {nextCursor ? (
            <button type="button" className="socialLoadMore" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? "Loading…" : "Show more posts"}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
