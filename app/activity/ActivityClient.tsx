"use client";

import type { Route } from "next";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import EmptyState from "@/components/ui/empty-state";
import { Chip } from "@/components/ui/chip";
import Screen from "@/components/ui/screen";
import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import ProfileMessageButton from "@/components/messages/ProfileMessageButton";
import SiteNav from "@/components/nav/SiteNav";
import { Button } from "@/components/ui/button";
import SampleSkeleton from "@/components/ui/sample-skeleton";
import { useIsSample } from "@/components/ui/sample-skeleton-context";
import NextBadgeChips from "@/components/profile/NextBadgeChips";
import { profilePath } from "@/lib/appLink";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { followActionLabel } from "@/lib/followRelation";
import {
  markMapFixesSeen,
  mapFixOutcomeHref,
  mapFixOutcomeLine,
  readMapFixOutcomes,
  readMapFixSeenAt,
  type MapFixOutcomeRead,
} from "@/lib/mapFixOutcomes";
import { ACTIVITY_REFRESH_EVENT, type NotificationDTO, type NotificationKind } from "@/lib/notifications";
import { discardBody } from "@/lib/responseBody";
import { normalizeHandle } from "@/lib/profiles";
import { relativeTime } from "@/lib/relativeTime";
import type { CrewInvitationInboxItem } from "@/lib/socialCrew";
import { crewInvitePath } from "@/lib/socialCrewsUi";
import { socialBoundaryCopy } from "@/lib/socialLaunch";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";

import "./activity.css";

// The kind filters offered in the desktop rail, in a stable order. Labels are
// nouns for the event class (the list rows carry the verb copy). Kept in lockstep
// with NotificationKind; a filter only renders when the loaded feed has that kind.
const KIND_FILTERS: ReadonlyArray<{ kind: NotificationKind; label: string }> = [
  { kind: "follow", label: "Follows" },
  { kind: "reaction", label: "Cheers" },
  { kind: "comment", label: "Comments" },
  { kind: "crawl_save", label: "Saves" },
  { kind: "crew_join_request", label: "Join requests" },
  { kind: "crew_join_accepted", label: "Let in" },
];

function verb(kind: NotificationKind): string {
  switch (kind) {
    case "follow":
      return "started following you";
    case "reaction":
      return "reacted to your Pint Drop";
    case "comment":
      return "commented on your Pint Drop";
    case "crawl_save":
      return "saved your crawl";
    case "crew_join_request":
      return "asked to join your crawl";
    case "crew_join_accepted":
      return "let you into their crawl";
    default:
      return "did something";
  }
}

// The subject link for a notification, or null when there's nothing to link to.
// follow → the actor's profile; reaction/comment → the drop on the map; crawl_save
// → the crawl story permalink; the two crew kinds → the crew page.
function subjectHref(n: NotificationDTO): Route | null {
  switch (n.kind) {
    case "follow":
      return profilePath(n.actorHandle);
    case "reaction":
    case "comment":
      return n.subjectRef ? `/map?drop=${encodeURIComponent(n.subjectRef)}` : null;
    case "crawl_save":
      return n.subjectRef ? (`/crawls/${encodeURIComponent(n.subjectRef)}` as Route) : null;
    case "crew_join_request":
    case "crew_join_accepted":
      return n.subjectRef ? (`/social/crews/${encodeURIComponent(n.subjectRef)}` as Route) : null;
    default:
      return null;
  }
}

// Per-kind tallies drive which filters render and the rail summary.
function activityTallies(items: readonly NotificationDTO[]): {
  kindCounts: Record<string, number>;
  unreadCount: number;
} {
  const kindCounts = items.reduce<Record<string, number>>((acc, n) => {
    acc[n.kind] = (acc[n.kind] ?? 0) + 1;
    return acc;
  }, {});
  const unreadCount = items.reduce((n, item) => (item.read ? n : n + 1), 0);
  return { kindCounts, unreadCount };
}

// Six rows across the four kinds, for the wait while the real ones are read.
// SampleSkeleton paints them out, so they only lay the grid out: a neutral
// handle, no subject name, and a date far enough back that it prints the same
// on the server and in the browser.
const SAMPLE_KINDS: readonly NotificationKind[] = [
  "follow",
  "reaction",
  "comment",
  "crawl_save",
  "reaction",
  "follow",
];
const SAMPLE_NOTIFICATIONS: readonly NotificationDTO[] = SAMPLE_KINDS.map((kind, index) => ({
  id: `sample-${index}`,
  actorHandle: "handle",
  kind,
  subjectRef: "sample",
  createdAt: "1970-01-15T12:00:00.000Z",
  read: true,
}));

function ignoreSampleFilter(): void {}

type MapFixRead = MapFixOutcomeRead & { seenBefore: number | null };
const NO_MAP_FIXES: MapFixRead = { outcomes: [], complete: false, seenBefore: null };

function MapFixList({ outcomes, complete, seenBefore, userId }: MapFixRead & { userId: string | null }): React.JSX.Element {
  const [visibleCount, setVisibleCount] = useState(10);
  useEffect(() => {
    if (userId) markMapFixesSeen(userId, { outcomes, complete }, visibleCount);
  }, [userId, outcomes, complete, visibleCount]);
  return (
    <section className="activityFixes" aria-labelledby="activity-fixes-title">
      <h2 id="activity-fixes-title" className="activitySectionTitle">Your map fixes</h2>
      <ul className="activityList">
        {outcomes.slice(0, visibleCount).map((outcome) => {
          const href = mapFixOutcomeHref(outcome);
          const unread = Date.parse(outcome.decidedAt) > (seenBefore ?? 0);
          return (
            <li key={outcome.id} className={unread ? "activityItem activityActionItem isUnread" : "activityItem activityActionItem"}>
              <span>
                <span className="activityVerb">{mapFixOutcomeLine(outcome)}</span>
                <span className="activityTime"> · {relativeTime(outcome.decidedAt)}</span>
              </span>
              {href ? (
                <Link<string> href={href} className="activityLink">
                  View
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
      {visibleCount < outcomes.length ? (
        <Chip onClick={() => setVisibleCount((count) => count + 10)}>Show more</Chip>
      ) : null}
    </section>
  );
}

function CrewInvitationList({ invitations }: { invitations: CrewInvitationInboxItem[] }) {
  return (
    <section className="activityInvitations" aria-labelledby="activity-invitations-title">
      <h2 id="activity-invitations-title" className="activitySectionTitle">Crawl invitations</h2>
      <ul className="activityList">
        {invitations.map(({ crewId, invitationId, title, hostHandle }) => (
          <li key={invitationId} className="activityItem activityActionItem">
            <span><strong className="activityVerb">{title}</strong> · Hosted by @{hostHandle}</span>
            <Link<string> className="activityLink" href={crewInvitePath(crewId, invitationId)} prefetch={false} aria-label={`Reply to ${title}`}>
              Reply
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FollowBackAction({ actor, refresh }: { actor: string; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function followBack() {
    setBusy(true);
    setError("");
    try {
      const response = await authedActionFetch(`/api/profiles/${encodeURIComponent(actor)}/follow`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "follow_back" }),
      }, { requiresIdentity: true });
      if (response.ok || response.status === 404 || response.status === 409) {
        discardBody(response);
        await refresh();
      } else {
        setError(errorMessageFrom(await response.json().catch(() => null), "Could not follow back. Try again."));
      }
    } catch {
      setError(offlineOrMessage("Could not follow back. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="activityFollowAction">
      <Button type="button" disabled={busy} onClick={() => void followBack()}>
        {busy ? "Following…" : followActionLabel("follows_you")}
      </Button>
      {error ? <p className="profileMessageError" role="status">{error}</p> : null}
    </div>
  );
}

/**
 * The ready grid: the desktop rail (kind filters and a quick tally, hidden
 * below 1024px, so the phone layout stays the single list it always was) and
 * the list. The wait draws this same body from sample rows.
 */
function ActivityGridBody({
  total,
  kindCounts,
  unreadCount,
  visibleItems,
  kindFilter,
  onKindFilter,
  lead,
  followActions,
}: {
  lead?: React.ReactNode;
  total: number;
  kindCounts: Record<string, number>;
  unreadCount: number;
  visibleItems: readonly NotificationDTO[];
  kindFilter: NotificationKind | "all";
  onKindFilter: (kind: NotificationKind | "all") => void;
  followActions?: { viewer: string; refresh: () => Promise<void> };
}): React.JSX.Element {
  // Sample rows never ask the server for their sample pages.
  const prefetch = useIsSample() ? false : undefined;
  return (
    <>
      <aside className="activityRail" aria-label="Filter activity">
        <div className="activityFilters" role="group" aria-label="Filter by kind">
          <Chip
            aria-pressed={kindFilter === "all"}
            onClick={() => onKindFilter("all")}
          >
            All
          </Chip>
          {KIND_FILTERS.filter((f) => (kindCounts[f.kind] ?? 0) > 0).map((f) => (
            <Chip
              key={f.kind}
              aria-pressed={kindFilter === f.kind}
              onClick={() => onKindFilter(f.kind)}
            >
              {f.label} ({kindCounts[f.kind]})
            </Chip>
          ))}
        </div>
        <dl className="activitySummary">
          <div className="activitySummaryRow">
            <dt>Total</dt>
            <dd>{total}</dd>
          </div>
          <div className="activitySummaryRow">
            <dt>Unread</dt>
            <dd>{unreadCount}</dd>
          </div>
        </dl>
      </aside>

      {lead}
      <ul className="activityList">
        {visibleItems.map((n) => {
          const href = subjectHref(n);
          const relation = followActions ? n.followRelation : undefined;
          const followBack = relation === "follows_you" && followActions;
          const mates = relation === "mates" && followActions;
          return (
            <li key={n.id} className={`activityItem${n.read ? "" : " isUnread"}${followBack || mates ? " activityFollowItem" : ""}`}>
              <span className="activityItemText">
                <Link<string> href={profilePath(n.actorHandle)} prefetch={prefetch} className="activityActor">
                  @{n.actorHandle}
                </Link>{" "}
                <span className="activityVerb">{mates ? "and you are mates" : verb(n.kind)}</span>
                {n.subjectLabel ? <span className="activitySubject">: {n.subjectLabel}</span> : null}
                <span className="activityTime">{followBack || mates ? null : " · "}{relativeTime(n.createdAt)}</span>
              </span>
              {followBack ? <FollowBackAction actor={n.actorHandle} refresh={followBack.refresh} /> : null}
              {mates ? (
                <div className="activityFollowAction">
                  <ProfileMessageButton targetHandle={n.actorHandle} viewerHandle={mates.viewer} />
                </div>
              ) : null}
              {href && !followBack && !mates ? (
                <Link<string> href={href} prefetch={prefetch} className="activityLink">
                  View
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export default function ActivityClient(): React.JSX.Element {
  const { accountRevision, handle: authHandle, identityResolved, user } = useAuth();
  const userId = user?.id ?? null;
  const viewerSession = useViewerSession();
  const identityReadyForSurface = identityResolved && !viewerSession.unresolved;
  const socialFriendsLaunchEnabled = useSocialFriendsLaunch();
  const [handle, setHandle] = useState("");
  const [handleReady, setHandleReady] = useState(false);
  const [items, setItems] = useState<NotificationDTO[]>([]);
  const [crewInvitations, setCrewInvitations] = useState<CrewInvitationInboxItem[]>([]);
  const [mapFixes, setMapFixes] = useState<MapFixRead>(NO_MAP_FIXES);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // Desktop-only kind filter. Defaults to "all", and the control that changes it
  // is CSS-hidden below 1024px, so the mobile render is always the full list —
  // unchanged from before this rail existed.
  const [kindFilter, setKindFilter] = useState<NotificationKind | "all">("all");
  const requestControllerRef = useRef<AbortController | null>(null);
  const accountRevisionRef = useRef(accountRevision);
  const [itemsRevision, setItemsRevision] = useState(accountRevision);

  useEffect(() => {
    accountRevisionRef.current = accountRevision;
  }, [accountRevision]);

  useEffect(() => {
    requestControllerRef.current?.abort();
    if (!socialFriendsLaunchEnabled) {
      void Promise.resolve().then(() => {
        setHandle("");
        setHandleReady(true);
        setItemsRevision(accountRevision);
        setItems([]);
        setCrewInvitations([]);
        setMapFixes(NO_MAP_FIXES);
        setFailed(false);
        setLoading(false);
      });
      return;
    }
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setHandle(
        identityReadyForSurface && viewerSession.signedIn
          ? normalizeHandle(authHandle ?? "")
          : "",
      );
      setHandleReady(identityReadyForSurface);
      setItemsRevision(accountRevision);
      setItems([]);
      setCrewInvitations([]);
      setMapFixes(NO_MAP_FIXES);
      setFailed(false);
    });
    return () => {
      active = false;
    };
  }, [
    accountRevision,
    authHandle,
    identityReadyForSurface,
    socialFriendsLaunchEnabled,
    viewerSession.signedIn,
  ]);

  const load = useCallback(async (background = false) => {
    if (!socialFriendsLaunchEnabled) {
      setLoading(false);
      return;
    }
    if (!handleReady) return;
    const h =
      identityReadyForSurface && viewerSession.signedIn
        ? normalizeHandle(authHandle ?? "")
        : "";
    if (!h) {
      setLoading(false);
      return;
    }
    if (!background) setLoading(true);
    setFailed(false);
    const requestRevision = accountRevision;
    const controller = new AbortController();
    requestControllerRef.current?.abort();
    requestControllerRef.current = controller;
    try {
      const res = await authedActionFetch(`/api/notifications?handle=${encodeURIComponent(h)}`, {
        signal: controller.signal,
      }, { requiresIdentity: true });
      if (controller.signal.aborted || accountRevisionRef.current !== requestRevision) return;
      if (!res.ok) {
        discardBody(res);
        setFailed(true);
        return;
      }
      const body = (await res.json()) as {
        notifications?: NotificationDTO[];
        crewInvitations?: CrewInvitationInboxItem[];
        mapFixes?: unknown;
        mapFixesComplete?: unknown;
      };
      if (controller.signal.aborted || accountRevisionRef.current !== requestRevision) return;
      setItems(Array.isArray(body.notifications) ? body.notifications : []);
      setCrewInvitations(Array.isArray(body.crewInvitations) ? body.crewInvitations : []);
      const read = readMapFixOutcomes(body.mapFixes, body.mapFixesComplete);
      setMapFixes({ ...read, seenBefore: userId ? readMapFixSeenAt(userId) : null });
      void authedActionFetch("/api/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle: h }),
        signal: controller.signal,
      }, { requiresIdentity: true }).catch(() => {});
    } catch {
      if (controller.signal.aborted || accountRevisionRef.current !== requestRevision) return;
      setFailed(true);
    } finally {
      if (!controller.signal.aborted && accountRevisionRef.current === requestRevision) setLoading(false);
    }
  }, [
    accountRevision,
    handleReady,
    authHandle,
    identityReadyForSurface,
    socialFriendsLaunchEnabled,
    userId,
    viewerSession.signedIn,
  ]);

  useEffect(() => {
    // Defer through a promise callback so setState (inside load) never runs
    // synchronously in the effect body (react-hooks/set-state-in-effect).
    let active = true;
    const refresh = () => void load(true);
    window.addEventListener(ACTIVITY_REFRESH_EVENT, refresh);
    void Promise.resolve().then(() => { if (active) void load(); });
    return () => {
      active = false;
      window.removeEventListener(ACTIVITY_REFRESH_EVENT, refresh);
      requestControllerRef.current?.abort();
    };
  }, [load]);

  // Per-kind tallies drive which filters render and the rail summary; both are
  // derived from the already-loaded feed (no extra fetch). The visible list is
  // the full feed unless a desktop filter narrows it.
  const accountItems = itemsRevision === accountRevision ? items : [];
  const accountInvitations = itemsRevision === accountRevision ? crewInvitations : [];
  const accountMapFixes = itemsRevision === accountRevision ? mapFixes : NO_MAP_FIXES;
  const mapFixList =
    accountMapFixes.outcomes.length > 0 ? <MapFixList key={accountRevision} {...accountMapFixes} userId={userId} /> : null;
  const { kindCounts, unreadCount } = activityTallies(accountItems);
  const visibleItems =
    kindFilter === "all" ? accountItems : accountItems.filter((n) => n.kind === kindFilter);
  const visibleHandle = itemsRevision === accountRevision ? handle : "";

  return (
    // The nav lives OUTSIDE the 640px-capped <main id="main"> (same shape as the other
    // pages' full-width shells) — nesting it inside the narrow column wrapped
    // the link row into three overlapping lines on desktop.
    <div className="activityShell">
      <SiteNav />

      <Screen
        as="main"
        id="main"
        className="activity"
        kicker="Your people"
        title="Activity"
        titleId="activity-title"
        lede="Who followed you, cheered a pint, left a comment, or saved your crawl."
        primary={visibleHandle.trim() ? <Link href="/map">Open the map</Link> : undefined}
        secondary={<Link href="/social">Find your lot</Link>}
      >
        {/* Quest chips (IDEAS B2-lite): "next badge" progress for the claimed
            handle. Renders nothing without a handle, so the signed-out empty
            state below stays exactly as it is. */}
        {handleReady && visibleHandle.trim() ? <NextBadgeChips handle={visibleHandle} /> : null}

        {socialFriendsLaunchEnabled && visibleHandle && !loading && !failed && accountInvitations.length ? (
          <CrewInvitationList invitations={accountInvitations} />
        ) : null}

        {!socialFriendsLaunchEnabled ? (
          <EmptyState title="Social preview">{socialBoundaryCopy("preview", false)}</EmptyState>
        ) : viewerSession.unresolved || !handleReady || loading ? (
          // The wait is the ready grid itself, drawn from sample rows and
          // painted out (components/ui/sample-skeleton.tsx): a plain list on
          // phones, rail and two-up timeline from 1024px, at the size the
          // answer will take.
          // The grid sits INSIDE the region: below 1024px .activityGrid is
          // `display: contents`, which draws no box, so on the region itself
          // it would drop the 600 ms hold and the pulse.
          <SampleSkeleton label="Loading your activity">
            <div className="activityGrid">
              <ActivityGridBody
                total={SAMPLE_NOTIFICATIONS.length}
                {...activityTallies(SAMPLE_NOTIFICATIONS)}
                visibleItems={SAMPLE_NOTIFICATIONS}
                kindFilter="all"
                onKindFilter={ignoreSampleFilter}
              />
            </div>
          </SampleSkeleton>
        ) : !visibleHandle.trim() ? (
          <EmptyState title="This corner is yours. Claim it." action={viewerSession.signedIn
            ? <Link href="/u/you#account-settings">Choose a handle</Link>
            : <Link href="/login?mode=signin&from=%2Factivity">Sign in</Link>}>
            {viewerSession.signedIn ? "Choose a handle" : "Sign in and choose a handle"} to see follows, cheers, comments and crawl saves here.
          </EmptyState>
        ) : failed ? (
          <div role="alert">
            <EmptyState
              title="Couldn't load your activity."
              action={
                <button type="button" onClick={() => void load()}>
                  Try again
                </button>
              }
            />
          </div>
        ) : accountItems.length === 0 && (mapFixList || accountInvitations.length > 0) ? (
          mapFixList
        ) : accountItems.length === 0 ? (
          // No way onward of its own: the head's quiet "Find your lot" already
          // goes to /social, and a second door to the same place is noise.
          <EmptyState title="Nothing's landed yet." mascot="empty">
            When someone follows you, cheers a Pint Drop, leaves a comment or
            saves one of your crawls, it turns up here. Go give them a reason
            to.
          </EmptyState>
        ) : (
          <div className="activityGrid">
            <ActivityGridBody
              key={accountRevision}
              lead={mapFixList}
              total={accountItems.length}
              kindCounts={kindCounts}
              unreadCount={unreadCount}
              visibleItems={visibleItems}
              kindFilter={kindFilter}
              onKindFilter={setKindFilter}
              followActions={{
                viewer: visibleHandle,
                refresh: async () => {
                  if (accountRevisionRef.current === accountRevision) await load(true);
                },
              }}
            />
          </div>
        )}
      </Screen>
    </div>
  );
}
