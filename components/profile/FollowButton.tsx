"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  followActionDescription,
  followActionLabel,
  followPendingLabel,
  followRelationHint,
  resolveFollowRelation,
} from "@/lib/followRelation";
import MovingText from "@/components/motion/MovingText";
import { useAuth } from "@/components/auth/AuthProvider";
import { reconcilePassportOverlap } from "./PassportData";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { errorMessageFrom, offlineOrMessage, RATE_LIMIT_RETRY_MESSAGE } from "@/lib/apiErrorMessage";
import type { FollowCounts } from "@/lib/followStore";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";

// Follow / unfollow control for a public profile. The follower handle is passed
// in by the page so this button stays dumb about where identity comes from, and
// the request carries the signed-in account's bearer token so the SERVER, not
// the body, decides who is acting. Without it a signed-in drinker's follow
// arrived anonymous, so their own linked handle read as a hijack attempt and
// the route answered "This handle belongs to a signed-in account." Optimistic:
// it flips state immediately, POSTs, and reconciles from the server's
// authoritative counts (or rolls back on failure). Rendered only when there IS
// a viewer handle and it differs from the profile owner — the page owns that
// gate.
//
// It carries BOTH follow edges because one of them cannot say where a
// friendship stands: "Following" and "Mates" look identical to a reader who
// only knows their own edge, and "Follows you" is invisible entirely. The
// resolution lives in lib/followRelation.ts, so the button holds state, never
// policy. Only the viewer's own edge is optimistic - a tap cannot make somebody
// else follow back, so `followsViewer` is never guessed.
export type FollowUpdate = { following: boolean; counts?: FollowCounts } | "recheck" | "uncertain";

type FollowButtonProps = {
  targetHandle: string;
  followerHandle: string;
  initialFollowing: boolean;
  /** Does the profile follow the viewer back? Drives "Mates" and "Follow back". */
  followsViewer?: boolean;
  retryUnfollow?: boolean;
  onCountsChange?: (update: FollowUpdate) => void;
};

export default function FollowButton({
  targetHandle,
  followerHandle,
  initialFollowing,
  followsViewer = false,
  retryUnfollow = false,
  onCountsChange,
}: FollowButtonProps) {
  const { user } = useAuth();
  const socialFriendsLaunchEnabled = useSocialFriendsLaunch();
  const [following, setFollowing] = useState(initialFollowing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    retryUnfollow && initialFollowing ? "Still following. Try again." : null,
  );
  const [retryAt, setRetryAt] = useState(0);
  const busyRef = useRef(false);
  const channelName = `pubmax:follow:${followerHandle}:${targetHandle}`;
  const peer = useRef<BroadcastChannel | null>(null);

  const recheck = useEffectEvent(() => {
    if (user) reconcilePassportOverlap(targetHandle, user.id, false);
    onCountsChange?.("recheck");
  });
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => { if (event.persisted) recheck(); };
    window.addEventListener("pageshow", restored);
    try {
      const channel = new window.BroadcastChannel(channelName);
      channel.onmessage = event => { if (event.data === "changed") recheck(); };
      peer.current = channel;
    } catch {
      // An embedded browser can deny cross-tab messages.
    }
    return () => {
      window.removeEventListener("pageshow", restored);
      peer.current?.close();
      peer.current = null;
    };
  }, [channelName]);

  function changed(update: Exclude<FollowUpdate, "recheck">) {
    if (user) reconcilePassportOverlap(targetHandle, user.id, update !== "uncertain" && update.following);
    try {
      // If the writer left the page, its old listener has already closed.
      const channel = peer.current ?? new window.BroadcastChannel(channelName);
      channel.postMessage("changed");
      if (channel !== peer.current) channel.close();
    } catch {
      // A closed channel must not prevent this tab from withdrawing the card.
    }
    onCountsChange?.(update);
  }

  useEffect(() => {
    if (!retryAt) return;
    const timer = setTimeout(() => setRetryAt(0), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [retryAt]);

  const relation = resolveFollowRelation({
    viewerFollowing: following,
    followsViewer,
  });
  const hint = followRelationHint(relation);

  async function toggle() {
    if (busyRef.current || retryAt > Date.now()) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    const accountSignal = readProviderAccountSignal();
    const next = !following;
    setFollowing(next); // optimistic

    try {
      const res = await authedActionFetch(`/api/profiles/${encodeURIComponent(targetHandle)}/follow`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          follower: followerHandle,
          action: next ? "follow" : "unfollow",
        }),
      }, { requiresIdentity: true });
      const body: unknown = await res.json().catch(() => null);
      if (accountSignal.aborted) return;
      if (!res.ok) {
        setFollowing(!next); // roll back
        // Deletion can commit before the server reads the new counts.
        if (!next && (res.status === 408 || res.status >= 500)) changed("uncertain");
        if (res.status === 429) {
          const header = res.headers.get("Retry-After")?.trim();
          const seconds = header ? Number(header) : NaN;
          const delay = Number.isFinite(seconds) && seconds >= 0
            ? seconds * 1_000
            : header ? Date.parse(header) - Date.now() : NaN;
          setRetryAt(Date.now() + (Number.isFinite(delay) ? Math.min(86_400_000, Math.max(1_000, delay)) : 60_000));
        }
        setError(
          offlineOrMessage(res.status === 429
            ? RATE_LIMIT_RETRY_MESSAGE
            : errorMessageFrom(body, "Could not update. Try again."))
        );
        return;
      }
      // Reconcile with the server's truth (handles already-following, races).
      const result = body as { following?: boolean; counts?: FollowCounts } | null;
      if (typeof result?.following !== "boolean") throw new Error("Follow state missing");
      setFollowing(result.following);
      changed({ following: result.following, counts: result.counts });
    } catch {
      if (accountSignal.aborted) return;
      setFollowing(!next); // roll back on network error
      if (!next) changed("uncertain");
      setError(
        offlineOrMessage("Could not update. Try again.")
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!socialFriendsLaunchEnabled) return null;

  return (
    <div className="profileFollow">
      <button
        type="button"
        className={`followBtn${following ? " isFollowing" : ""}${relation === "mates" ? " isMates" : ""}`}
        data-primary-action=""
        aria-pressed={following}
        aria-label={followActionDescription(relation, targetHandle)}
        disabled={busy || retryAt > 0}
        onClick={toggle}
      >
        <MovingText>
          {busy ? followPendingLabel(resolveFollowRelation({
            viewerFollowing: !following,
            followsViewer,
          })) : followActionLabel(relation)}
        </MovingText>
      </button>
      {hint ? <span className="followHint">{hint}</span> : null}
      {error ? (
        <span className="followError" role="status">
          {error}
        </span>
      ) : null}
    </div>
  );
}
