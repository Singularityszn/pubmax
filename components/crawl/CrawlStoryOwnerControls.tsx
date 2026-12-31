"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { authedActionFetch } from "@/lib/authedFetch";
import { subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { readDeviceHandle } from "@/lib/identityClaimClient";
import { discardBody } from "@/lib/responseBody";

// Owner-only edit/delete controls for a durable Crawl Story (story 35). The story
// page is a server component and never knows who is viewing; this client island
// reads the viewer's self-asserted handle from localStorage (the same
// `pubmax_handle` the rest of the app writes) and only renders when it matches the
// story's author handle. The server route re-checks authorship (isAuthor) on every
// PATCH/DELETE — this is a UX affordance, not the security boundary.
//
// AUTHORSHIP note: matching on a self-asserted handle is a WEAK client gate (see
// app/api/crawls/[slug]/route.ts). It hides the controls from non-owners; the API
// is what actually enforces ownership, and since it began requiring a VERIFIED
// ACTOR a signed-out viewer whose device remembers this handle is refused there
// with a 401. That refusal gets its own line, because "Could not delete this
// crawl." would read as an outage over a door the reader can still walk through.

// The server cannot know the viewer, so it renders nothing, and hydration must
// render the same nothing before the device handle is read.
function serverSnapshot(): string {
  return "";
}

function refusalLine(status: number): string {
  if (status === 401) return "Sign in to the account that made this crawl to delete it.";
  if (status === 403) return "You can only delete your own crawls.";
  return "Couldn’t delete this crawl. Try again.";
}

export default function CrawlStoryOwnerControls({
  slug,
  authorHandle,
}: {
  slug: string;
  authorHandle: string;
}) {
  const router = useRouter();
  // The device handle, read after hydration (the server snapshot is ""). A
  // browser that blocks storage reads as a stranger.
  const viewer = useSyncExternalStore(subscribeDeviceIdentity, readDeviceHandle, serverSnapshot);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Only the author sees the controls. A handle mismatch (or a signed-out viewer)
  // renders nothing.
  if (!viewer || viewer !== authorHandle.trim().toLowerCase()) return null;

  async function handleDelete() {
    if (busy) return;
    if (typeof window !== "undefined" && !window.confirm("Delete this crawl? You can’t undo this.")) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await authedActionFetch(`/api/crawls/${encodeURIComponent(slug)}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle: viewer }),
      }, { requiresIdentity: true });
      if (!res.ok) {
        discardBody(res);
        setMessage(refusalLine(res.status));
        return;
      }
      // Gone — send the (former) author back to the crawls index.
      router.push("/crawls");
    } catch {
      setMessage("Couldn’t delete this crawl. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="storyOwnerControls" role="group" aria-label="Your crawl">
      <button
        type="button"
        className="storySecondaryBtn"
        onClick={handleDelete}
        disabled={busy}
        aria-busy={busy}
      >
        {busy ? "Deleting…" : "Delete crawl"}
      </button>
      {message ? (
        <p role="alert" style={{ margin: "6px 0 0", fontSize: "13px", color: "var(--color-negative)" }}>
          {message}
        </p>
      ) : null}
    </div>
  );
}
