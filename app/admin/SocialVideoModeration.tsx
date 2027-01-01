"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";

import { discardBody } from "@/lib/responseBody";

type ReportedStory = {
  id: string;
  kind: "photo" | "video";
  caption: string;
  created_at: string;
  review_revision: number;
};
type LoadState = "loading" | "ready" | "unavailable";

const SESSION_FETCH: RequestInit = { credentials: "include" };

export default function SocialVideoModeration() {
  const [items, setItems] = useState<ReportedStory[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<Record<string, "child_abuse_imagery" | "terrorism" | "">>({});

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/social-videos", SESSION_FETCH);
      if (!response.ok) discardBody(response);
      const body = response.ok ? (await response.json()) as { stories?: ReportedStory[] } : null;
      setItems(body?.stories ?? []);
      setState(body ? "ready" : "unavailable");
    } catch {
      setState("unavailable");
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function decide(item: ReportedStory, decision: "approved" | "rejected") {
    const { id } = item;
    setPending(id);
    setError(null);
    try {
      const response = await fetch("/api/admin/social-videos", {
        ...SESSION_FETCH,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyId: id, decision, expectedRevision: item.review_revision, ...(decision === "rejected" ? { category: categories[id] } : {}) }),
      });
      discardBody(response);
      if (response.status === 409) {
        setError("That report changed. Check the refreshed reports.");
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
      <h2 className="admin-section">Reported Social stories</h2>
      {state === "loading" ? <div className="admin-empty" role="status">Loading reports…</div> : null}
      {state === "unavailable" ? (
        <div className="admin-empty" role="alert">
          <span>Couldn&apos;t load story reports.</span>
          <button type="button" className="admin-retry" onClick={() => { setState("loading"); void load(); }}>Try again</button>
        </div>
      ) : null}
      {state === "ready" && items.length === 0 ? (
        <div className="admin-empty"><strong>No reported Social stories</strong></div>
      ) : null}
      {error ? <p className="admin-note" role="alert">{error}</p> : null}
      {state === "ready" && items.length > 0 ? (
        <div className="admin-list">
          {items.map((item) => (
            <article className="admin-card" key={item.id}>
              {item.kind === "photo" ? <Image unoptimized width={360} height={640} className="admin-video" src={`/api/admin/social-videos?storyId=${item.id}`} alt="Reported story" /> : <video
                className="admin-video"
                src={`/api/admin/social-videos?storyId=${item.id}`}
                controls
                preload="metadata"
                aria-label={`Reported story video ${item.id}`}
              />}
              <div className="admin-meta">
                <span>Story {item.id}</span>
                {item.caption ? <span>{item.caption}</span> : null}
                <span>Uploaded <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time></span>
              </div>
              <div className="admin-actions">
                <button type="button" className="admin-btn admin-restore" disabled={pending !== null} onClick={() => void decide(item, "approved")}>
                  {pending === item.id ? "Saving…" : "Close report"}
                </button>
                <label className="admin-inline-label">Illegal content category
                  <select value={categories[item.id] ?? ""} onChange={(event) => setCategories((current) => ({ ...current, [item.id]: event.target.value as "child_abuse_imagery" | "terrorism" | "" }))}>
                    <option value="">Choose a category</option>
                    <option value="child_abuse_imagery">Child abuse imagery</option>
                    <option value="terrorism">Terrorism</option>
                  </select>
                </label>
                <button type="button" className="admin-btn admin-keep" disabled={pending !== null || !categories[item.id]} onClick={() => void decide(item, "rejected")}>
                  Remove story
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </>
  );
}
