"use client";


import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { authedActionFetch } from "@/lib/authedFetch";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { discardBody } from "@/lib/responseBody";

import {
  SocialViewerState,
  type SocialViewerPhase,
} from "@/components/social/SocialViewerState";
import { relativeTime } from "@/lib/relativeTime";
import DeleteOwnPost from "@/components/social/DeleteOwnPost";
import YourPostPhotos from "./YourPostPhotos";
import "./yourPosts.css";
import { SocialPostEditor } from "./SocialPostEditor";

type LegacyOutboxItem = {
  id: string;
  moderationState: "pending" | "needs_review";
  revision: number;
  createdAt: string;
};
type OutboxItem = SocialPostDTO | LegacyOutboxItem;

function isPost(item: OutboxItem): item is SocialPostDTO {
  return "body" in item && "ownedByViewer" in item;
}

function mergeItems(
  current: OutboxItem[],
  incoming: OutboxItem[],
  source: "page" | "save" = "page",
): OutboxItem[] {
  const byId = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) {
    const existing = byId.get(item.id);
    if (existing && isPost(existing) && isPost(item)) {
      // Audience edits advance the mutation version without changing the content revision.
      if (item.mutationVersion < existing.mutationVersion) continue;
      if (source === "save") {
        if (item.mutationVersion === existing.mutationVersion) continue;
        // PATCH omits the extra photos. An owner read at the same version can replace them.
        if (item.revision === existing.revision && !item.extraPhotos && existing.extraPhotos) {
          byId.set(item.id, { ...item, extraPhotos: existing.extraPhotos });
          continue;
        }
      }
    } else if (existing && item.revision < existing.revision) continue;
    byId.set(item.id, item);
  }
  return [...byId.values()].sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt),
  );
}

function stateLabel(item: OutboxItem): string {
  if (item.moderationState === "needs_review") return "Unpublished";
  if (item.moderationState === "pending") return "Unpublished";
  if (!isPost(item)) return "Approved";
  return {
    private: "Private",
    friends: "Friends",
    public: "Public",
  }[item.visibility];
}

export default function SocialOutbox({
  draftScope,
  submittedPost,
  removedPostIds,
  onPostChanged,
  onPostRemoved,
}: {
  draftScope: string | null;
  submittedPost: SocialPostDTO | null;
  removedPostIds: ReadonlySet<string>;
  onPostChanged: (post?: SocialPostDTO) => void;
  onPostRemoved: (postId: string) => void;
}) {
  const { identityResolved, user } = useAuth();
  const viewerPhase: SocialViewerPhase =
    !identityResolved ? "unresolved" : user ? "resolved" : "signed-out";
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPage = useCallback(async (
    cursor: string | null = null,
    signal?: AbortSignal,
  ) => {
    if (cursor) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (cursor) {
        params.set("cursor", cursor);
        params.set("limit", "20");
      }
      const response = await authedActionFetch(
        `/api/social/outbox${params.size ? `?${params}` : ""}`,
        { cache: "no-store", signal }, { requiresIdentity: true },
      );
      if (!response.ok) {
        discardBody(response);
        throw new Error("Outbox read failed");
      }
      const value = (await response.json()) as {
        posts?: OutboxItem[];
        nextCursor?: string | null;
      };
      if (signal?.aborted) return;
      setItems((current) => mergeItems(current, value.posts ?? []));
      setNextCursor(value.nextCursor ?? null);
    } catch {
      if (signal?.aborted) return;
      setError(cursor
        ? "Couldn't load older posts. Try again."
        : "Couldn't load your posts. Try again.");
    } finally {
      if (!signal?.aborted) {
        if (cursor) setLoadingMore(false);
        else setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (viewerPhase !== "resolved") return;
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (controller.signal.aborted) return;
      if (submittedPost) setItems(current => mergeItems(current, [submittedPost], "save"));
      return loadPage(null, controller.signal);
    });
    return () => controller.abort();
  }, [loadPage, submittedPost, viewerPhase]);

  const visibleItems = (submittedPost ? mergeItems(items, [submittedPost], "save") : items)
    .filter((item) => !removedPostIds.has(item.id));
  if (viewerPhase !== "resolved") {
    return (
      <section
        className="socialOutbox yourPosts"
        aria-labelledby="social-outbox-title"
      >
        <h2 id="social-outbox-title">Your posts</h2>
        <SocialViewerState
          phase={viewerPhase}
          loadingLabel="Loading your posts"
          inviteMessage="See your posts."
        />
      </section>
    );
  }
  if (visibleItems.length === 0 && !error) return null;
  return (
    <section
      className="socialOutbox yourPosts"
      aria-labelledby="social-outbox-title"
      aria-busy={loading || loadingMore}
    >
      <h2 id="social-outbox-title">Your posts</h2>
      {error ? <p role="alert">{error}</p> : null}
      <ul>
        {(expanded ? visibleItems : visibleItems.slice(0, 3)).map((item) => (
          <li key={item.id} className="socialOutboxItem">
            {isPost(item) && item.ownedByViewer ? <YourPostPhotos post={item} /> : null}
            <div className="yourPostDetails">
              <div className="yourPostMeta">
                <strong>{stateLabel(item)}</strong>
                <time dateTime={item.createdAt}>{relativeTime(item.createdAt)}</time>
              </div>
              {isPost(item) ? (
                <>
                  {item.body ? <p>{item.body}</p> : null}
                  {draftScope && item.ownedByViewer ? (
                    <SocialPostEditor
                      post={item}
                      draftScope={draftScope}
                      triggerLabel="Edit"
                      onSaved={(updated) => {
                        if (updated) {
                          setItems((current) => mergeItems(current, [updated], "save"));
                        }
                        onPostChanged(updated);
                      }}
                    />
                  ) : null}
                  {item.ownedByViewer ? <DeleteOwnPost post={item} onRemoved={onPostRemoved} /> : null}
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {error && !loading ? (
        <button
          className="socialOutboxRetry"
          type="button"
          onClick={() => void loadPage()}
        >
          Retry
        </button>
      ) : null}
      {visibleItems.length > 3 ? (
        <button className="socialOutboxMore" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show fewer posts" : "Show older posts"}
        </button>
      ) : null}
      {nextCursor && (expanded || visibleItems.length <= 3) ? (
        <button
          className="socialOutboxMore"
          type="button"
          aria-busy={loadingMore}
          aria-label="Load more"
          disabled={loadingMore}
          onClick={() => { setExpanded(true); void loadPage(nextCursor); }}
        >
          {loadingMore ? "Loading…" : "Load more"}
        </button>
      ) : null}
    </section>
  );
}
