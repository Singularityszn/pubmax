"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";

import { discardBody } from "@/lib/responseBody";

type HeldVideo = { postId: string; contentType: string; byteSize: number; createdAt: string; hasPoster: boolean };
type HeldStory = { id: string; kind: "photo" | "video"; caption: string; created_at: string; reported: boolean; review_revision: number };
type ReviewItem = { id: string; kind: "photo" | "video"; src: string; poster?: string; details: string; createdAt: string; expectedRevision?: number };
type LoadState = "loading" | "ready" | "unavailable";

const SESSION_FETCH: RequestInit = { credentials: "include" };

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function SocialVideoModeration() {
  return <><MediaReviewQueue stories={false} /><MediaReviewQueue stories /></>;
}

function MediaReviewQueue({ stories }: { stories: boolean }) {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const subject = stories ? "stories" : "videos";

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/admin/social-videos${stories ? "?queue=stories" : ""}`, SESSION_FETCH);
      if (!response.ok) discardBody(response);
      const body = response.ok ? (await response.json()) as { videos?: HeldVideo[]; stories?: HeldStory[] } : null;
      setItems(stories ? (body?.stories ?? []).map((story) => ({
        id: story.id, kind: story.kind, expectedRevision: story.review_revision, src: `/api/admin/social-videos?storyId=${story.id}`,
        details: [story.reported ? "Reported" : "Awaiting review", story.caption].filter(Boolean).join(" · "), createdAt: story.created_at,
      })) : (body?.videos ?? []).map((video) => ({
        id: video.postId, kind: "video", src: `/api/admin/social-videos?postId=${video.postId}`,
        poster: video.hasPoster ? `/api/admin/social-videos?postId=${video.postId}&asset=poster` : undefined,
        details: megabytes(video.byteSize), createdAt: video.createdAt,
      })));
      setState(body ? "ready" : "unavailable");
    } catch {
      setState("unavailable");
    }
  }, [stories]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function decide(item: ReviewItem, decision: "approved" | "rejected") {
    const { id } = item;
    setPending(id);
    setError(null);
    try {
      const response = await fetch("/api/admin/social-videos", {
        ...SESSION_FETCH,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(stories ? { storyId: id, decision, expectedRevision: item.expectedRevision } : { postId: id, decision }),
      });
      discardBody(response);
      if (stories && response.status === 409) {
        setError("That story changed. Review the refreshed queue.");
        await load();
        return;
      }
      if (!response.ok) throw new Error("refused");
      setItems((current) => current.filter((item) => item.id !== id));
    } catch {
      setError("That decision did not save. Try again.");
    } finally {
      setPending(null);
    }
  }

  return (
    <>
      <h2 className="admin-section">Social {subject} awaiting review</h2>
      {state === "loading" ? <div className="admin-empty" role="status">Loading {subject}…</div> : null}
      {state === "unavailable" ? (
        <div className="admin-empty" role="alert">
          <span>Social {subject} could not be loaded.</span>
          <button type="button" className="admin-retry" onClick={() => { setState("loading"); void load(); }}>Try again</button>
        </div>
      ) : null}
      {state === "ready" && items.length === 0 ? (
        <div className="admin-empty"><strong>No Social {subject} awaiting review</strong></div>
      ) : null}
      {error ? <p className="admin-note" role="alert">{error}</p> : null}
      {state === "ready" && items.length > 0 ? (
        <div className="admin-list">
          {items.map((item) => (
            <article className="admin-card" key={item.id}>
              {item.kind === "photo" ? <Image unoptimized width={360} height={640} className="admin-video" src={item.src} alt="Story awaiting review" /> : <video
                className="admin-video"
                src={item.src}
                poster={item.poster}
                controls
                preload="metadata"
                aria-label={`Video awaiting review ${item.id}`}
              />}
              <div className="admin-meta">
                <span>{stories ? "Story" : "Post"} {item.id}</span>
                <span>{item.details}</span>
                <span>Uploaded <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></span>
                {item.poster ? <span>Check the cover and the whole clip.</span> : null}
              </div>
              <div className="admin-actions">
                <button type="button" className="admin-btn admin-restore" disabled={pending !== null} onClick={() => void decide(item, "approved")}>
                  {pending === item.id ? "Saving…" : "Approve"}
                </button>
                <button type="button" className="admin-btn admin-keep" disabled={pending !== null} onClick={() => void decide(item, "rejected")}>
                  Reject
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
}
