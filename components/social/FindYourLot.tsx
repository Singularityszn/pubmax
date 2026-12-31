"use client";

// WP7 find-your-lot: prefix search for claimed handles + follow / open profile.
// Friendship stays mutual - follow here is one side; they follow back to share
// a lot. Invite link entry pulls a mate in with one share.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { authedActionFetch } from "@/lib/authedFetch";
import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import {
  followActionLabel,
  followPendingLabel,
  followRelationHint,
  isFollowRelation,
  type FollowRelation,
} from "@/lib/followRelation";
import { discardBody } from "@/lib/responseBody";
import { displayHandle } from "@/lib/handleDisplay";
import { normalizeHandle } from "@/lib/profiles";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { MAY_KNOW_COPY, mayKnowLine } from "@/lib/peopleYouMayKnow";
import type { PublicMatch } from "@/lib/profileSearch.server";

import SurfaceNav from "@/components/ui/surface-nav";
import StoryDialog from "./StoryDialog";
import FriendHubInvite from "./FriendHubInvite";
import { Button } from "@/components/ui/button";
import StarterPacks from "./StarterPacks";
import { usePeopleYouMayKnow } from "./usePeopleYouMayKnow";

import "./findYourLot.css";

type FollowState = "idle" | "working" | "done" | "error";

function avatarInitial(handle: string): string {
  const clean = normalizeHandle(handle);
  return clean ? clean.slice(0, 1).toUpperCase() : "?";
}

export function FindYourLotBody({
  compact = false,
  searchOnly = false,
  query: heldQuery,
  onQueryChange,
}: {
  myHandle?: string | null;
  compact?: boolean;
  /** For a page that already shows the viewer's own link. */
  searchOnly?: boolean;
  /** A page that mounts this lane in more than one place holds the typed
   * handle itself, so the swap between places keeps what was typed. */
  query?: string;
  onQueryChange?: (query: string) => void;
}) {
  const socialFriendsLaunchEnabled = useSocialFriendsLaunch();
  const { accountRevision } = useAuth();
  // A sign-in door is a claim about the viewer, so it waits for the live
  // session. While that is unresolved this lane offers the claim-a-handle
  // route to nobody and the sign-in route to nobody.
  const viewerSession = useViewerSession();
  const identityViewerHandle = useViewerHandle();
  const [ownQuery, setOwnQuery] = useState("");
  const query = heldQuery ?? ownQuery;
  const showSearchHelp = normalizeHandle(query).length === 1;
  const setQuery = onQueryChange ?? setOwnQuery;
  const [searchAttempt, setSearchAttempt] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const [matches, setMatches] = useState<PublicMatch[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [followByHandle, setFollowByHandle] = useState<Record<string, FollowState>>({});
  const [notice, setNotice] = useState("");
  const [viewerStateKey, setViewerStateKey] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const accountRevisionRef = useRef(accountRevision);
  const viewerRef = useRef("");
  const viewer = viewerSession.signedIn
    ? normalizeHandle(identityViewerHandle ?? "")
    : "";
  const viewerKey = `${accountRevision}:${viewer}`;
  const mayKnow = usePeopleYouMayKnow(viewerKey, socialFriendsLaunchEnabled && Boolean(viewer));

  useEffect(() => {
    accountRevisionRef.current = accountRevision;
    viewerRef.current = viewer;
  }, [accountRevision, viewer]);

  useEffect(() => {
    void Promise.resolve().then(() => {
      setViewerStateKey(viewerKey);
      setFollowByHandle({});
      setMatches([]);
      setNotice("");
    });
  }, [accountRevision, viewerKey]);

  useEffect(() => {
    if (!socialFriendsLaunchEnabled) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const q = query.trim().replace(/^@+/, "").toLowerCase();
    // Defer setState out of the effect body (react-hooks/set-state-in-effect).
    if (q.length < 2) {
      void Promise.resolve().then(() => {
        setMatches([]);
        setStatus("idle");
      });
      return () => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
      };
    }
    void Promise.resolve().then(() => {
      setMatches([]);
      setStatus("loading");
    });
    // One controller per effect run: a new query, a switch of account or the
    // session resolving cancels the request in flight, so a late answer for the
    // previous viewer can never overwrite the current viewer's relations.
    const controller = new AbortController();
    debounceRef.current = setTimeout(() => {
      void (async () => {
        try {
          // Naming the viewer lets the answer say who they already follow, so a
          // mate is never offered a Follow they have already pressed.
          const viewerQuery = viewer ? `&viewer=${encodeURIComponent(viewer)}` : "";
          const response = await authedActionFetch(
            `/api/profiles/search?q=${encodeURIComponent(q)}${viewerQuery}`,
            { cache: "no-store", signal: controller.signal },
            { requiresIdentity: true },
          );
          if (controller.signal.aborted) {
            discardBody(response);
            return;
          }
          if (!response.ok) {
            discardBody(response);
            setStatus("error");
            setMatches([]);
            return;
          }
          const body = (await response.json()) as { matches?: PublicMatch[] };
          if (controller.signal.aborted) return;
          setMatches(
            Array.isArray(body.matches)
              ? body.matches.map((match) => ({
                  ...match,
                  relation: isFollowRelation(match.relation) ? match.relation : undefined,
                }))
              : [],
          );
          setStatus("ready");
        } catch {
          if (controller.signal.aborted) return;
          setStatus("error");
          setMatches([]);
        }
      })();
    }, 220);
    return () => {
      controller.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [accountRevision, query, searchAttempt, socialFriendsLaunchEnabled, viewer]);

  async function follow(handle: string) {
    if (!socialFriendsLaunchEnabled || !viewer) {
      setNotice("Sign in and claim a handle first.");
      return;
    }
    if (normalizeHandle(handle) === viewer) return;
    const requestRevision = accountRevision;
    const requestViewer = viewer;
    setFollowByHandle((current) => ({ ...current, [handle]: "working" }));
    setNotice("");
    try {
      const response = await authedActionFetch(
        `/api/profiles/${encodeURIComponent(handle)}/follow`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ follower: viewer }),
        }, { requiresIdentity: true },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as unknown;
        throw new Error(errorMessageFrom(body, "Could not follow them."));
      }
      if (accountRevisionRef.current !== requestRevision || viewerRef.current !== requestViewer) return;
      setFollowByHandle((current) => ({ ...current, [handle]: "done" }));
    } catch (error) {
      if (accountRevisionRef.current !== requestRevision || viewerRef.current !== requestViewer) return;
      setFollowByHandle((current) => ({ ...current, [handle]: "error" }));
      setNotice(error instanceof Error ? error.message : "Could not follow them.");
    }
  }

  if (!socialFriendsLaunchEnabled) return null;

  const viewerStateReady = viewerStateKey === viewerKey;
  const visibleFollowByHandle = viewerStateReady ? followByHandle : {};

  function lotRow(match: PublicMatch, via?: readonly string[]) {
    const followState = visibleFollowByHandle[match.handle] ?? "idle";
    const isSelf = viewer && match.handle === viewer;
    // The edge the page was told about, moved on by a tap made since.
    const startingRelation = match.relation ?? "none";
    const relation: FollowRelation =
      followState === "done"
        ? startingRelation === "follows_you" || startingRelation === "mates"
          ? "mates"
          : "following"
        : startingRelation;
    const hint = followRelationHint(relation);
    const alreadyFollowing = relation === "following" || relation === "mates";
    return (
      <li key={match.id} className="findLot__row">
        <Link
          className="findLot__identity"
          prefetch={false}
          href={`/u/${encodeURIComponent(match.handle)}`}
        >
          <span className="findLot__avatar" aria-hidden="true">
            {match.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- owned avatar path
              <img src={match.avatarUrl} alt="" loading="lazy" decoding="async" />
            ) : (
              avatarInitial(match.handle)
            )}
          </span>
          <span className="findLot__names">
            <span className="findLot__handle">
              {displayHandle(match.handle)}
            </span>
            {match.displayName ? (
              <span className="findLot__display">{match.displayName}</span>
            ) : null}
            {via?.length ? (
              <span className="findLot__display">{mayKnowLine(via)}</span>
            ) : null}
            {hint && !isSelf ? (
              <span className="findLot__hint">{hint}</span>
            ) : null}
          </span>
        </Link>
        {isSelf ? (
          <span className="findLot__self">You</span>
        ) : !viewer ? (
          // A stranger is not offered a sign-in door on every row: the
          // page they are on already carries the one door. A signed-in
          // drinker with no handle yet is told the one thing missing.
          viewerSession.signedIn ? (
            <Button asChild variant="ghost"><Link href="/u/you">Claim a handle to follow</Link></Button>
          ) : null
        ) : (
          <button
            type="button"
            className="findLot__follow"
            disabled={followState === "working" || alreadyFollowing}
            onClick={() => void follow(match.handle)}
          >
            {followState === "working"
              ? followPendingLabel(relation)
              : followActionLabel(relation)}
          </button>
        )}
      </li>
    );
  }


  return (
    <section
      className={compact ? "findLot findLot--compact" : "findLot"}
      aria-labelledby="find-lot-title"
    >
      <h2 id="find-lot-title" className={searchOnly ? "findLot__title" : "srOnly"}>
        {searchOnly ? "Find a mate" : "Find your mates"}
      </h2>
      <p className="findLot__body">
        Follow each other to become mates.
      </p>

      <div className="findLot__search">
        <label className="findLot__field">
          <span className="srOnly">Search handles</span>
          <span className="findLot__at" aria-hidden="true">@</span>
          <input
            ref={searchInput}
            aria-describedby={showSearchHelp ? "find-lot-search-help" : undefined}
            type="search"
            autoComplete="off"
            spellCheck={false}
            inputMode="search"
            placeholder="Their handle"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            maxLength={100}
          />
        </label>
        {query ? (
          <button
            className="findLot__clear"
            type="button"
            onClick={() => {
              setQuery("");
              searchInput.current?.focus();
            }}
          >
            Clear
          </button>
        ) : null}
      </div>
      {showSearchHelp ? (
        <p id="find-lot-search-help" className="findLot__muted">Enter two characters.</p>
      ) : null}

      {status === "loading" ? (
        <p className="findLot__muted" role="status">
          Looking&hellip;
        </p>
      ) : null}
      {status === "error" ? (
        <div className="findLot__recovery" role="alert">
          <p className="findLot__error">Couldn&rsquo;t search right now.</p>
          <button
            className="findLot__follow"
            type="button"
            onClick={() => setSearchAttempt((attempt) => attempt + 1)}
          >
            Try search again
          </button>
        </div>
      ) : null}
      {status === "ready" && matches.length === 0 ? (
        <p className="findLot__muted" role="status">
          {viewer && !searchOnly
            ? "Nobody here has that handle. Check the spelling, or send them your link."
            : "Nobody here has that handle. Check the spelling."}
        </p>
      ) : null}

      {viewerStateReady && matches.length > 0 ? (
        <ul className="findLot__list">
          {matches.map((match) => lotRow(match))}
        </ul>
      ) : null}

      {!query && mayKnow.length > 0 ? (
        <section className="findLot__mayKnow" aria-labelledby="find-lot-may-know">
          <h3 id="find-lot-may-know" className="findLot__subtitle">
            {MAY_KNOW_COPY.title}
          </h3>
          <p className="findLot__muted">{MAY_KNOW_COPY.lead}</p>
          <ul className="findLot__list">
            {mayKnow.map((person) =>
              lotRow(
                {
                  id: person.handle,
                  handle: person.handle,
                  displayName: person.displayName,
                  avatarUrl: person.avatarUrl,
                  relation: person.relation,
                },
                person.via,
              ),
            )}
          </ul>
        </section>
      ) : null}

      {searchOnly ? null : <>
        {viewer ? <FriendHubInvite key={viewerKey} handle={viewer} /> : viewerSession.signedOut ? (
          <Link className="findLot__follow" href="/login?from=%2Fsocial">Sign in to get your link</Link>
        ) : viewerSession.signedIn ? <Link className="findLot__claimLink" href="/u/you">Claim a handle to get your link</Link> : null}
        <StarterPacks compact />
      </>}

      {notice ? (
        <p className="findLot__error" role="alert">
          {notice}
        </p>
      ) : null}
    </section>
  );
}

export default function FindYourLot({ open: heldOpen, onOpenChange, ...props }: Parameters<typeof FindYourLotBody>[0] & {
  /** Set by a search elsewhere on the page, whose answer shows in this sheet. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = heldOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const enabled = useSocialFriendsLaunch();
  if (!enabled) return null;
  return (
    <>
      <button className="findLot__follow" type="button" onClick={() => setOpen(true)}>Invite mates</button>
      {open ? (
        <StoryDialog label="Find or invite mates" className="friendHubSheet" onClose={() => setOpen(false)}>
          <header className="friendHubSheet__header">
            <h2>Find or invite mates</h2>
            <SurfaceNav backLabel={null} homeLabel="Close" onHome={() => setOpen(false)} />
          </header>
          <FindYourLotBody {...props} />
        </StoryDialog>
      ) : null}
    </>
  );
}
