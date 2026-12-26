"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import NavPendingIndicator from "@/components/nav/NavPendingIndicator";
import { authedActionFetch } from "@/lib/authedFetch";
import { readMapFixOutcomes, readMapFixSeenAt, unseenMapFixCount } from "@/lib/mapFixOutcomes";
import { discardBody } from "@/lib/responseBody";
import { normalizeHandle } from "@/lib/profileHandle";
import { ACTIVITY_REFRESH_EVENT } from "@/lib/notifications";
import { safeLocalStorage } from "@/lib/safeStorage";
import { subscribeVisiblePolling } from "@/lib/visiblePolling";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";

const HANDLE_KEY = "pubmax_handle";
const POLL_MS = 60_000;

function readHandle(): string {
  return normalizeHandle(safeLocalStorage()?.getItem(HANDLE_KEY) ?? "");
}

export default function NotificationBell(): React.JSX.Element | null {
  const router = useRouter();
  const { user, handle: authHandle } = useAuth();
  const userId = user?.id;
  const socialFriendsLaunchEnabled = useSocialFriendsLaunch();
  const [handle, setHandle] = useState("");
  const [unreadResult, setUnreadResult] = useState<{
    userId: string;
    handle: string;
    count: number;
    invites: number;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastAnswerRef = useRef<{ userId: string; handle: string; count: number; invites: number } | null>(null);

  useEffect(() => {
    if (!socialFriendsLaunchEnabled) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const fromAuth = normalizeHandle(authHandle ?? "");
      setHandle(fromAuth || readHandle());
    });
    return () => {
      active = false;
    };
  }, [authHandle, socialFriendsLaunchEnabled]);

  const effectiveHandle = normalizeHandle(authHandle ?? "") || handle.trim();
  const ownUnread = unreadResult?.userId === userId && unreadResult?.handle === effectiveHandle
    ? unreadResult
    : null;
  const unread = ownUnread?.count ?? 0;
  const invites = ownUnread?.invites ?? 0;
  const total = unread + invites;

  const refresh = useCallback(async () => {
    if (document.visibilityState === "hidden") return;
    if (abortRef.current && !abortRef.current.signal.aborted) return;
    if (!socialFriendsLaunchEnabled) return;
    if (!userId) {
      setUnreadResult(null);
      return;
    }
    const h = effectiveHandle;
    if (!h) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await authedActionFetch(`/api/notifications?handle=${encodeURIComponent(h)}`, {
        signal: controller.signal,
      }, { requiresIdentity: true });
      if (!res.ok) {
        discardBody(res);
        return;
      }
      const body = (await res.json()) as { unread?: number; mapFixes?: unknown; mapFixesComplete?: unknown; crewInvitations?: unknown };
      if (controller.signal.aborted || abortRef.current !== controller) return;
      const unreadFixes = unseenMapFixCount(readMapFixOutcomes(body.mapFixes, body.mapFixesComplete).outcomes, readMapFixSeenAt(userId));
      const answer = {
        userId,
        handle: h,
        count: (typeof body.unread === "number" ? body.unread : 0) + unreadFixes,
        invites: Array.isArray(body.crewInvitations) ? body.crewInvitations.length : 0,
      };
      const last = lastAnswerRef.current;
      lastAnswerRef.current = answer;
      setUnreadResult(answer);
      // Activity reads the same inbox on mount, so only a changed answer is news to it.
      if (last?.userId === answer.userId && last.handle === answer.handle
        && (last.count !== answer.count || last.invites !== answer.invites)) {
        window.dispatchEvent(new Event(ACTIVITY_REFRESH_EVENT));
      }
    } catch {
      // Aborted / offline — leave the badge as-is; the nav never breaks on this.
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [effectiveHandle, socialFriendsLaunchEnabled, userId]);

  useEffect(() => {
    if (!socialFriendsLaunchEnabled) return;
    // A signed-out visitor has nothing to poll: the inbox refuses them.
    if (!userId) {
      void Promise.resolve().then(() => setUnreadResult(null));
      return;
    }
    if (!effectiveHandle) return;
    return subscribeVisiblePolling(() => void refresh(), POLL_MS, () => abortRef.current?.abort());
  }, [effectiveHandle, refresh, socialFriendsLaunchEnabled, userId]);

  // A signed-out visitor has no activity to read, so the bell is not drawn for
  // them at all (Oct 2026 UX audit): an icon with nothing behind it is noise in
  // the header. It appears once a session exists.
  if (!user) return null;

  const counts = [
    ...(unread ? [`${unread} unread`] : []),
    ...(invites ? [`${invites} crawl ${invites === 1 ? "invitation" : "invitations"}`] : []),
  ];
  const label = !socialFriendsLaunchEnabled ? "Social preview"
    : counts.length ? `Activity: ${counts.join(", ")}` : "Activity";

  return (
    <Link
      href="/activity"
      // Warmed on intent by the handler below, so Next's automatic on-sight
      // prefetch is turned off: this control rides SiteNav on every route, and
      // a dynamic route prefetched on sight is a server render queued in front
      // of the page the reader is waiting for (components/nav/IntentLink.tsx).
      prefetch={false}
      className="siteNavBell navPendingLink"
      aria-label={label}
      title={label}
      onClick={() => window.dispatchEvent(new Event(ACTIVITY_REFRESH_EVENT))}
      onPointerDown={() => {
        try {
          router.prefetch("/activity");
        } catch {
          // prefetch is best-effort
        }
      }}
    >
      <Bell size={20} aria-hidden="true" />
      {socialFriendsLaunchEnabled && total > 0 ? (
        // Remounting on total changes replays the CSS pop-in without
        // separate animation state (siteNav.css .siteNavBellBadge).
        <span key={total} className="siteNavBellBadge" aria-hidden="true">
          {total > 99 ? "99+" : total}
        </span>
      ) : null}
      <NavPendingIndicator />
    </Link>
  );
}
