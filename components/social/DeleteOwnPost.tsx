"use client";

import { useEffect, useRef, useState } from "react";

import MessageConfirmDialog from "@/components/messages/MessageConfirmDialog";
import { errorMessageFrom, offlineOrMessage, readApiJson } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { forgetSurfaceSnapshots } from "@/lib/surfaceDataCache";

const FAILED = "Couldn't delete this post. Try again.";

/** The post and its button are gone, so the reader lands on the list that held them. */
function landOn(list: HTMLElement | null) {
  const target = list?.isConnected ? list : document.getElementById("main-content");
  if (!target) return;
  if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
  target.style.outline = "none";
  target.focus({ preventScroll: true });
}

/** The one question before a post of your own is deleted. */
export function DeletePostDialog({ postId, mutationVersion, opener, onRemoved, onClose }: {
  postId: string;
  mutationVersion: number;
  opener: HTMLElement | null;
  onRemoved: (postId: string) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A retry after a lost answer sends the same key, so the server replays its first answer.
  const attempt = useRef<{ version: number; key: string } | null>(null);
  const landing = useRef<{ list: HTMLElement | null } | null>(null);
  // The focus trap hands focus back when this closes, so land after it.
  useEffect(() => () => {
    const place = landing.current;
    if (place) window.setTimeout(() => landOn(place.list));
  }, []);

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    const request = attempt.current ??= { version: mutationVersion, key: crypto.randomUUID() };
    const path = `/api/social/posts/${encodeURIComponent(postId)}`;
    try {
      const response = await authedActionFetch(path, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "Idempotency-Key": request.key },
        body: JSON.stringify({ action: "remove", expectedMutationVersion: request.version }),
      }, { requiresIdentity: true });
      if (!response.ok && response.status !== 404) {
        setError(errorMessageFrom(await readApiJson(response), FAILED));
        return;
      }
      discardBody(response);
      if (response.status === 404) {
        // The server says "not found" for a changed post too. Read it to tell the two apart.
        const latest = await authedActionFetch(path, { cache: "no-store" }, { requiresIdentity: true });
        if (latest.ok) {
          const { post } = await latest.json() as { post: SocialPostDTO };
          attempt.current = { version: post.mutationVersion, key: crypto.randomUUID() };
          setError("This post changed since you opened it. Delete it anyway?");
          return;
        }
        discardBody(latest);
        if (latest.status !== 404) {
          setError(FAILED);
          return;
        }
      }
      landing.current = { list: opener?.closest<HTMLElement>("section") ?? null };
      forgetSurfaceSnapshots("social-posts:");
      onRemoved(postId);
    } catch {
      setError(offlineOrMessage(FAILED));
    } finally {
      setBusy(false);
    }
  }

  return (
    <MessageConfirmDialog
      title="Delete this post?"
      line="Any photos, comments and score go too. You can't undo this."
      confirmLabel={busy ? "Deleting…" : "Delete post"}
      busy={busy}
      error={error}
      onConfirm={() => void remove()}
      onCancel={onClose}
    />
  );
}

/** The delete door beside Edit in your own list. */
export default function DeleteOwnPost({ post, onRemoved }: { post: SocialPostDTO; onRemoved: (postId: string) => void }) {
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" className="socialEditButton" onClick={(event) => setOpener(event.currentTarget)}>Delete post</button>
      {opener ? <DeletePostDialog postId={post.id} mutationVersion={post.mutationVersion} opener={opener} onRemoved={onRemoved} onClose={() => setOpener(null)} /> : null}
    </>
  );
}
