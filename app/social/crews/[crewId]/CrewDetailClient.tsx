"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { finishPlanActionShare } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";
import SiteNav from "@/components/nav/SiteNav";
import CrewAttendance from "@/components/social/CrewAttendance";
import CrewChatLink from "@/components/social/CrewChatLink";
import CrewSeeAgain from "@/components/social/CrewSeeAgain";
import PlanLiveLocation from "@/components/plan/PlanLiveLocation";
import { liveShareCrewStopSeat, subscribeLiveShare } from "@/lib/planLiveLocationShare";
import { authedActionFetch, authedFetch } from "@/lib/authedFetch";
import { trackCrewArrivedReceipts, trackHostLoopStep } from "@/lib/hostLoopAnalytics";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { clearingBell } from "@/lib/notificationBellRead";
import { discardBody } from "@/lib/responseBody";
import { useRefreshAt } from "@/lib/useRefreshAt";
import { displayHandle } from "@/lib/handleDisplay";
import { normalizeHandle } from "@/lib/profiles";
import type {
  CrawlAdmissionSettings as AdmissionSettings,
  SocialCrewJoinRequestDTO,
  SocialCrewReadDTO,
} from "@/lib/socialCrew";
import {
  CREW_INVITE_LINK_NOTE,
  CREW_MUTUALS_ONLY_NOTE,
  CREW_OWNER_LEAVE_NOTE,
  CREW_PHASE_LABEL,
  CREW_VISIBILITY_LABEL,
  canLeaveCrew,
  canManageCrew,
  crewIdempotencyKey,
  crewInviteUrl,
  crewStartsCaption,
  parseCrewMutation,
  parseCrewJoinRequestQueue,
  parseCrewRead,
} from "@/lib/socialCrewsUi";

import "@/components/social/crews.css";
import CrawlAdmissionSettings from "./CrawlAdmissionSettings";
import CrewHost from "./CrewHost";
import CrewJoined from "./CrewJoined";
import CrewMembers from "./CrewMembers";
import CrewDetailPreview from "./CrewDetailPreview";
import CrewPlanSection, { CREW_PLAN_ANCHOR } from "./CrewPlanSection";

type LoadState = "loading" | "ready" | "missing" | "error";
type JoinRequestLoadState = "idle" | "loading" | "ready" | "error";
type Match = { id: string; handle: string; displayName?: string };
type IdentityMessage = { identityKey: string; text: string } | null;
const noStopSeat = () => null;

function CrewArrivalControl({ arrival, busy, onMark }: {
  arrival: { open: boolean; here: boolean };
  busy: boolean;
  onMark: () => void;
}) {
  return (
    <section className="crews__notice" aria-labelledby="crew-arrival-title">
      <h2 id="crew-arrival-title" className="crews__title">On the night</h2>
      <p className="crews__muted" role="status">
        {arrival.here ? "You're marked Here." : arrival.open
          ? "Let the crew know when you've arrived." : "Arrival is only open on the night."}
      </p>
      <button
        type="button"
        className={arrival.here ? "crews__button" : "crews__button crews__button--primary"}
        disabled={busy || !arrival.open || arrival.here}
        aria-pressed={arrival.here}
        onClick={onMark}
      >
        {busy ? "Working…" : arrival.here ? "You're here" : "I'm here"}
      </button>
    </section>
  );
}

export default function CrewDetailClient({
  crewId,
  invitationId,
  reviewing = false,
}: {
  crewId: string;
  invitationId: string | null;
  reviewing?: boolean;
}) {
  const router = useRouter();
  const { accountRevision, identityResolved, user } = useAuth();
  const crewApi = `/api/social/crews/${encodeURIComponent(crewId)}`;
  const inviteQuery = invitationId ? `?invitation=${encodeURIComponent(invitationId)}` : "";
  const identityKey = String(accountRevision);
  const scopeKey = `${crewId}:${identityKey}:${identityResolved ? "resolved" : "unresolved"}`;
  const [status, setStatus] = useState<LoadState>("loading");
  const [crew, setCrew] = useState<SocialCrewReadDTO | null>(null);
  const liveLocationSeat = useSyncExternalStore(subscribeLiveShare, liveShareCrewStopSeat, noStopSeat);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<IdentityMessage>(null);
  const [notice, setNotice] = useState<IdentityMessage>(null);
  const [viewerHandle, setViewerHandle] = useState("");
  const [lot, setLot] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Match[]>([]);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [joinRequests, setJoinRequests] = useState<SocialCrewJoinRequestDTO[]>([]);
  const [joinRequestsHaveMore, setJoinRequestsHaveMore] = useState(false);
  const [joinRequestStatus, setJoinRequestStatus] =
    useState<JoinRequestLoadState>("idle");
  const [joinRequestAttempt, setJoinRequestAttempt] = useState(0);
  const [focusJoinRequests, setFocusJoinRequests] = useState(false);
  const [loadedIdentityKey, setLoadedIdentityKey] = useState<string | null>(null);
  const searchDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const joinRequestHeading = useRef<HTMLHeadingElement | null>(null);
  const previousScopeKey = useRef(scopeKey);
  const queueRefreshAuthorityRevision = useRef<number | null>(null);
  const canRefreshArrival = identityResolved && loadedIdentityKey === identityKey
    && crew?.kind === "member" && crew.visibility === "open" && Boolean(crew.arrival);
  const arrival = crew?.kind === "member" ? crew.arrival : undefined;

  // An answer belongs to the screen it was given on.
  const [reviewed, setReviewed] = useState(reviewing);
  if (reviewed !== reviewing) {
    setReviewed(reviewing);
    setNotice(null);
    setProblem(null);
  }

  const refreshCrew = useCallback(() => setAttempt((value) => value + 1), []);
  useRefreshAt(arrival, canRefreshArrival, refreshCrew);

  useEffect(() => {
    if (previousScopeKey.current === scopeKey) return;
    previousScopeKey.current = scopeKey;
    void Promise.resolve().then(() => {
      if (previousScopeKey.current !== scopeKey) return;
      setCrew(null);
      setStatus("loading");
      setBusy(false);
      setNotice(null);
      setProblem(null);
      setViewerHandle("");
      setLot([]);
      setQuery("");
      setMatches([]);
      setInviteLink(null);
      setCopied(false);
      setJoinRequests([]);
      setJoinRequestsHaveMore(false);
      setJoinRequestStatus("idle");
      setFocusJoinRequests(false);
      setLoadedIdentityKey(null);
      queueRefreshAuthorityRevision.current = null;
    });
  }, [scopeKey]);

  useEffect(() => {
    if (!identityResolved) return;
    let active = true;
    const controller = new AbortController();
    // A read again for the same account keeps the page, so a control in use stays put.
    void Promise.resolve().then(() => setStatus((current) => (current === "ready" ? current : "loading")));
    authedActionFetch(`${crewApi}${inviteQuery}`, {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    }, { requiresIdentity: true })
      .then(async (response) => {
        if (response.status === 404) {
          discardBody(response);
          return "missing" as const;
        }
        if (!response.ok) {
          discardBody(response);
          throw new Error("Crew unavailable");
        }
        const read = parseCrewRead(await response.json());
        if (!read) throw new Error("Crew malformed");
        return read;
      })
      .then((result) => {
        if (!active) return;
        setLoadedIdentityKey(identityKey);
        if (result === "missing") {
          setCrew(null);
          setNotice(null);
          setProblem(null);
          setJoinRequests([]);
          setJoinRequestsHaveMore(false);
          setJoinRequestStatus("idle");
          setFocusJoinRequests(false);
          setStatus("missing");
          return;
        }
        setCrew(result);
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if (!active || (error instanceof DOMException && error.name === "AbortError")) {
          return;
        }
        setLoadedIdentityKey(identityKey);
        setCrew(null);
        setNotice(null);
        setProblem(null);
        setJoinRequests([]);
        setJoinRequestsHaveMore(false);
        setJoinRequestStatus("idle");
        setFocusJoinRequests(false);
        setStatus("error");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [attempt, crewApi, identityKey, identityResolved, inviteQuery, scopeKey]);

  useEffect(() => {
    if (loadedIdentityKey !== identityKey || crew?.kind !== "preview" || crew.joinRequestState !== "pending") return;
    window.addEventListener("focus", refreshCrew);
    return () => window.removeEventListener("focus", refreshCrew);
  }, [crew, identityKey, loadedIdentityKey, refreshCrew]);

  useEffect(() => {
    if (
      !identityResolved ||
      loadedIdentityKey !== identityKey ||
      crew?.kind !== "member" ||
      !canManageCrew(crew.viewer.role)
    ) {
      return;
    }
    let active = true;
    const controller = new AbortController();
    void Promise.resolve().then(() => setJoinRequestStatus((current) => (current === "ready" ? current : "loading")));
    authedActionFetch(
      `/api/social/crews/${encodeURIComponent(crewId)}/join-requests`,
      {
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      }, { requiresIdentity: true },
    )
      .then(async (response) => {
        if (response.status === 404) {
          discardBody(response);
          return "missing" as const;
        }
        if (!response.ok) {
          discardBody(response);
          throw new Error("Join requests unavailable");
        }
        const queue = parseCrewJoinRequestQueue(await response.json());
        if (!queue) throw new Error("Join requests malformed");
        return queue;
      })
      .then((queue) => {
        if (!active) return;
        if (queue === "missing") {
          setJoinRequests([]);
          setJoinRequestsHaveMore(false);
          setJoinRequestStatus("idle");
          const authorityRevision =
            crew?.kind === "member" ? crew.authorityRevision : null;
          if (
            authorityRevision !== null &&
            queueRefreshAuthorityRevision.current !== authorityRevision
          ) {
            queueRefreshAuthorityRevision.current = authorityRevision;
            setAttempt((value) => value + 1);
          }
          return;
        }
        setJoinRequests(queue.items);
        setJoinRequestsHaveMore(queue.hasMore);
        setJoinRequestStatus("ready");
      })
      .catch((error: unknown) => {
        if (!active || (error instanceof DOMException && error.name === "AbortError")) {
          return;
        }
        setJoinRequests([]);
        setJoinRequestsHaveMore(false);
        setJoinRequestStatus("error");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [crew, crewId, identityKey, identityResolved, joinRequestAttempt, loadedIdentityKey]);

  useEffect(() => {
    if (
      !focusJoinRequests ||
      status !== "ready" ||
      joinRequestStatus !== "ready"
    ) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      joinRequestHeading.current?.focus();
      setFocusJoinRequests(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusJoinRequests, joinRequestStatus, status]);

  useEffect(() => {
    if (!identityResolved) return;
    let active = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await authedActionFetch("/api/social/access", {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal,
        }, { requiresIdentity: true });
        if (!response.ok) {
          discardBody(response);
          return;
        }
        const body = (await response.json()) as { viewerHandle?: unknown };
        const handle =
          typeof body.viewerHandle === "string" ? normalizeHandle(body.viewerHandle) : "";
        if (!active || !handle) return;
        setViewerHandle(handle);
        const lotResponse = await authedFetch(
          `/api/profiles/${encodeURIComponent(handle)}/lot`,
          { cache: "no-store", signal: controller.signal },
          { requiresIdentity: true },
        );
        if (!lotResponse.ok) {
          discardBody(lotResponse);
          return;
        }
        const lotBody = (await lotResponse.json()) as { lot?: unknown };
        if (!active) return;
        setLot(Array.isArray(lotBody.lot) ? (lotBody.lot as string[]) : []);
      } catch {
        // The crew still reads without a lot to offer.
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [identityKey, identityResolved]);

  useEffect(() => {
    if (searchDebounce.current) clearTimeout(searchDebounce.current);
    const clean = normalizeHandle(query);
    if (clean.length < 2) {
      void Promise.resolve().then(() => setMatches([]));
      return () => {
        if (searchDebounce.current) clearTimeout(searchDebounce.current);
      };
    }
    const controller = new AbortController();
    searchDebounce.current = setTimeout(() => {
      void (async () => {
        try {
          const response = await authedFetch(
            `/api/profiles/search?q=${encodeURIComponent(clean)}`,
            { cache: "no-store", signal: controller.signal },
            { requiresIdentity: true },
          );
          if (!response.ok) {
            discardBody(response);
            setMatches([]);
            return;
          }
          const body = (await response.json()) as { matches?: Match[] };
          setMatches(Array.isArray(body.matches) ? body.matches : []);
        } catch {
          setMatches([]);
        }
      })();
    }, 220);
    return () => {
      controller.abort();
      if (searchDebounce.current) clearTimeout(searchDebounce.current);
    };
  }, [query]);

  const write = useCallback(
    async (
      path: string,
      init: { method: string; body?: string; prefix: string },
    ): Promise<Record<string, unknown> | null> => {
      const response = await authedActionFetch(path, {
        method: init.method,
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "idempotency-key": crewIdempotencyKey(init.prefix),
        },
        ...(init.body === undefined ? {} : { body: init.body }),
      }, { requiresIdentity: true });
      const body = (await response.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!response.ok) {
        throw new Error(errorMessageFrom(body, "That didn't go through."));
      }
      return body;
    },
    [],
  );

  const run = useCallback(
    async (task: () => Promise<void>) => {
      if (busy) return;
      setBusy(true);
      setProblem(null);
      try {
        await task();
      } catch (error) {
        setProblem({
          identityKey,
          text: error instanceof Error ? error.message : "That didn't go through.",
        });
      } finally {
        setBusy(false);
      }
    },
    [busy, identityKey],
  );

  const decideInvitation = (action: "accept" | "decline") =>
    run(async () => {
      if (!invitationId) return;
      await clearingBell(write(
        `/api/social/crews/${encodeURIComponent(crewId)}/invitations/${encodeURIComponent(invitationId)}`,
        { method: "PATCH", body: JSON.stringify({ action }), prefix: "crew-invite-decide" },
      ));
      if (action === "decline") {
        router.replace("/activity");
        return;
      }
      setNotice({
        identityKey,
        text: "You're in. Everybody already on this night is now in your lot.",
      });
      setAttempt((value) => value + 1);
    });

  const invite = (targetProfileId: string, handle: string) =>
    run(async () => {
      const body = await write(
        `/api/social/crews/${encodeURIComponent(crewId)}/invitations`,
        {
          method: "POST",
          body: JSON.stringify({ targetProfileId }),
          prefix: "crew-invite",
        },
      );
      const outcome = parseCrewMutation(body);
      if (!outcome?.invitationId) throw new Error("Could not invite them.");
      if (crew?.kind === "member") finishPlanActionShare(safeSessionStorage(), user?.id, crew.plan.plan.id);
      setInviteLink(
        crewInviteUrl(
          crewId,
          outcome.invitationId,
          typeof window === "undefined" ? undefined : window.location.origin,
        ),
      );
      setNotice({ identityKey, text: `Invited @${handle}.` });
      setQuery("");
      setMatches([]);
    });

  const inviteHandle = (handle: string) =>
    run(async () => {
      const response = await fetch(`/api/profiles/${encodeURIComponent(handle)}`, {
        cache: "no-store",
      });
      const body = (await response.json().catch(() => null)) as
        | { profile?: { id?: string } | null }
        | null;
      const profileId = body?.profile?.id;
      if (typeof profileId !== "string") throw new Error("Could not find that mate.");
      await invite(profileId, handle);
    });

  const leave = () =>
    run(async () => {
      await write(`/api/social/crews/${encodeURIComponent(crewId)}/leave`, {
        method: "POST",
        body: "{}",
        prefix: "crew-leave",
      });
      router.push("/social");
    });

  const markArrival = () =>
    run(async () => {
      if (crew?.kind !== "member" || !crew.arrival?.open || crew.arrival.here) return;
      const result = await write(`/api/social/crews/${encodeURIComponent(crewId)}/arrival`, {
        method: "POST",
        body: JSON.stringify({ here: true }),
        prefix: "crew-arrival",
      });
      if (result?.here !== true) throw new Error("Could not update your arrival.");
      if (previousScopeKey.current !== scopeKey) return;
      setCrew((current) => current?.kind === "member" && current.arrival
        ? { ...current, arrival: { ...current.arrival, here: true } } : current);
      trackCrewArrivedReceipts(result.crewArrived);
    });

  const changeJoinRequest = (action: "request" | "cancel") =>
    run(async () => {
      const body = await write(`${crewApi}/join-requests${inviteQuery}`, {
        method: action === "request" ? "POST" : "DELETE",
        body: "{}",
        prefix: "crew-join",
      });
      if (action === "request") trackHostLoopStep("request", parseCrewMutation(body), crew);
      setAttempt((value) => value + 1);
    });

  const saveAdmission = (settings: Omit<AdmissionSettings, "shareToken">, said = "Crawl settings saved.") =>
    run(async () => {
      if (crew?.kind !== "member" || crew.viewer.role !== "owner") return;
      await write(crewApi, {
        method: "PATCH",
        body: JSON.stringify({ ...settings, expectedAuthorityRevision: crew.authorityRevision }),
        prefix: "crawl-admission",
      });
      setNotice({ identityKey, text: said });
      refreshCrew();
    });

  const removeMember = ({ memberId, label }: { memberId: string; label: string }) => {
    if (!window.confirm(`Remove ${label} from this crawl?`)) return;
    void run(async () => {
      await write(`${crewApi}/members/${encodeURIComponent(memberId)}`, {
        method: "DELETE", body: "{}", prefix: "crew-remove-member",
      });
      setNotice({ identityKey, text: `${label} was removed.` });
      refreshCrew();
    });
  };

  const decideJoinRequest = (
    request: SocialCrewJoinRequestDTO,
    decision: "accept" | "decline",
  ) =>
    run(async () => {
      let outcome: ReturnType<typeof parseCrewMutation> = null;
      try {
        outcome = parseCrewMutation(await write(
          `/api/social/crews/${encodeURIComponent(crewId)}/join-requests/${encodeURIComponent(request.requestId)}`,
          {
            method: "PATCH",
            body: JSON.stringify({ decision }),
            prefix: "crew-join-decide",
          },
        ));
      } catch (error) {
        setFocusJoinRequests(true);
        // Somebody else may have filled the last place or answered first.
        refreshCrew();
        throw error;
      }
      trackHostLoopStep("decide", outcome);
      setJoinRequests((current) =>
        current.filter((item) => item.requestId !== request.requestId),
      );
      setNotice({
        identityKey,
        text:
          decision === "accept"
            ? `${displayHandle(request.requesterHandle)} joined the crew.`
            : `Declined ${displayHandle(request.requesterHandle)}.`,
      });
      setFocusJoinRequests(true);
      setJoinRequestAttempt((value) => value + 1);
      if (decision === "accept") setAttempt((value) => value + 1);
    });

  const copyInvite = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      if (crew?.kind === "member") finishPlanActionShare(safeSessionStorage(), user?.id, crew.plan.plan.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch {
      setProblem({ identityKey, text: "Could not copy the link." });
    }
  };

  const saveNote = async (note: string, expectedNoteRevision: number) => {
    try {
      await write(crewApi, {
        method: "PATCH", body: JSON.stringify({ meetingNote: note, expectedNoteRevision }), prefix: "crew-meeting-note",
      });
    } finally {
      refreshCrew();
    }
  };

  // Until the night has ended, its host and the guests they let in each open on their own screen.
  const night = identityResolved && loadedIdentityKey === identityKey && status === "ready" && crew?.kind === "member"
    && crew.visibility === "open" && crew.phase !== "ended" && crew.openCrawl
    ? { crew, openCrawl: crew.openCrawl } : null;
  const hosting = night && canManageCrew(night.crew.viewer.role) ? night : null;
  const joined = hosting ? null : night;

  const body = (() => {
    if (!identityResolved || loadedIdentityKey !== identityKey) {
      return (
        <div className="crews__skeletons" aria-label="Loading crew">
          <span />
          <span />
        </div>
      );
    }
    if (status === "loading") {
      return (
        <div className="crews__skeletons" aria-hidden="true">
          <span />
          <span />
        </div>
      );
    }
    if (status === "missing") {
      return (
        <section className="crews__notice" role="status">
          <h1>This crew isn&apos;t open to you.</h1>
          <p className="crews__muted">
            Only the people on the night and the host&apos;s mates can see a crew.
            Ask them for a link.
          </p>
          <Link className="crews__button" href="/social">
            Back to Social
          </Link>
        </section>
      );
    }
    if (status === "error" || !crew) {
      return (
        <section className="crews__notice" role="alert">
          <h1>Could not load this crew.</h1>
          <button
            type="button"
            className="crews__button"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </button>
        </section>
      );
    }

    if (crew.kind === "preview") {
      return (
        <CrewDetailPreview
          crew={crew}
          invitationId={invitationId}
          busy={busy}
          onDecideInvitation={(decision) => void decideInvitation(decision)}
          onChangeJoinRequest={(action) => void changeJoinRequest(action)}
        />
      );
    }

    const starts = crewStartsCaption(crew.startsAt);
    const manages = canManageCrew(crew.viewer.role);
    const ownsCrawl = crew.viewer.role === "owner";
    const hostScreen = hosting ? (
      <CrewHost {...hosting} requests={{ items: joinRequests, hasMore: joinRequestsHaveMore, status: joinRequestStatus }}
        reviewing={reviewing} busy={busy} titleRef={joinRequestHeading}
        said={notice?.identityKey === identityKey ? notice.text : ""} problem={problem?.identityKey === identityKey ? problem.text : ""}
        onDecide={(request, decision) => void decideJoinRequest(request, decision)}
        onRetry={() => setJoinRequestAttempt((value) => value + 1)}
        onTakeRequests={(acceptsRequests) => void saveAdmission({ acceptsRequests, capacity: hosting.openCrawl.capacity },
          acceptsRequests ? "You’re taking requests again." : "Listing closed.")}
        onSaveNote={saveNote} />
    ) : null;
    if (hostScreen && reviewing) return hostScreen;
    return (
      <>
        {hostScreen ?? (joined ? <CrewJoined {...joined} busy={busy} onLeave={() => void leave()} /> : <header className="crewPage__head">
          <h1>{crew.title}</h1>
          <p className="crewPage__meta">
            <span className="crews__status">{manages ? "Hosting" : "Going"}</span>
            {crew.phase !== "planning" ? <span>{CREW_PHASE_LABEL[crew.phase]}</span> : null}
            {crew.nightArea ? <span>{crew.nightArea}</span> : null}
            {starts ? <time dateTime={crew.startsAt}>{starts}</time> : null}
            <span>{CREW_VISIBILITY_LABEL[crew.visibility]}</span>
          </p>
          {crew.plan.stops.length ? (
            <a className="crewPage__planLink" href={`#${CREW_PLAN_ANCHOR}`}>See the plan</a>
          ) : null}
        </header>)}

        {ownsCrawl && crew.admission ? (
          <CrawlAdmissionSettings key={`${crew.admission.acceptsRequests}-${crew.admission.capacity}`}
            planId={crew.plan.plan.id} settings={crew.admission} busy={busy} onSave={(settings) => void saveAdmission(settings)} />
        ) : null}

        {manages && !hosting ? (
          joinRequestStatus === "ready" ? (
            <section aria-labelledby="crew-join-requests-title">
              <h2
                id="crew-join-requests-title"
                className="crews__title"
                ref={joinRequestHeading}
                tabIndex={-1}
              >
                Requests to join
              </h2>
              {joinRequests.length > 0 ? (
                <ul className="crews__list">
                  {joinRequests.map((request) => (
                    <li key={request.requestId} className="crews__member">
                      <Link
                        className="crews__memberHandle"
                        prefetch={false}
                        href={`/u/${encodeURIComponent(request.requesterHandle)}`}
                      >
                        {displayHandle(request.requesterHandle)}
                      </Link>
                      <div className="crews__formActions">
                        <button
                          type="button"
                          className="crews__button crews__button--primary"
                          disabled={busy}
                          aria-label={`Approve ${displayHandle(request.requesterHandle)}`}
                          onClick={() => void decideJoinRequest(request, "accept")}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="crews__button"
                          disabled={busy}
                          aria-label={`Decline ${displayHandle(request.requesterHandle)}`}
                          onClick={() => void decideJoinRequest(request, "decline")}
                        >
                          Decline
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="crews__muted">No one has asked to join.</p>
              )}
              {joinRequestsHaveMore ? (
                <p className="crews__note">More requests are waiting.</p>
              ) : null}
            </section>
          ) : joinRequestStatus === "loading" ? (
            <section aria-labelledby="crew-join-requests-loading">
              <h2 id="crew-join-requests-loading" className="crews__title">
                Requests to join
              </h2>
              <div className="crews__skeletons" aria-label="Loading join requests">
                <span />
              </div>
            </section>
          ) : joinRequestStatus === "error" ? (
            <section
              className="crews__notice"
              aria-labelledby="crew-join-requests-error"
              role="alert"
            >
              <h2 id="crew-join-requests-error" className="crews__title">
                Could not load join requests.
              </h2>
              <button
                type="button"
                className="crews__button"
                onClick={() => setJoinRequestAttempt((value) => value + 1)}
              >
                Try again
              </button>
            </section>
          ) : null
        ) : null}

        <CrewPlanSection crew={crew} />
        <PlanLiveLocation seat={{ planId: crew.plan.plan.id, via: "crew" }} ownerKey={`${crew.viewer.memberId}:${accountRevision ?? 0}`} />

        {crew.visibility === "open" && crew.arrival ? (
          <CrewArrivalControl arrival={crew.arrival} busy={busy} onMark={() => void markArrival()} />
        ) : null}
        {crew.visibility === "open" ? <CrewAttendance crewId={crew.crewId} members={crew.members} identityKey={identityKey} hosts={canManageCrew(crew.viewer.role)} /> : null}

        <CrewSeeAgain crewId={crew.crewId} identityKey={identityKey} visibility={crew.visibility} viewerRole={crew.viewer.role} />

        <CrewChatLink crew={crew} scope={scopeKey} write={write} refresh={refreshCrew} />
        <CrewMembers crew={crew} busy={busy} onRemove={ownsCrawl ? removeMember : undefined} />

        {manages ? (
          <section aria-labelledby="crew-invite-title">
            <h2 id="crew-invite-title" className="crews__title">
              Bring your lot
            </h2>
            <p className="crews__note">{CREW_MUTUALS_ONLY_NOTE}</p>

            {lot.length > 0 ? (
              <ul className="crews__list">
                {lot
                  .filter(
                    (handle) =>
                      !crew.members.some((member) => member.handle === handle),
                  )
                  .slice(0, 8)
                  .map((handle) => (
                    <li key={handle} className="crews__member">
                      <span className="crews__memberHandle">
                        {displayHandle(handle)}
                      </span>
                      <button
                        type="button"
                        className="crews__button"
                        disabled={busy}
                        onClick={() => void inviteHandle(handle)}
                      >
                        Invite
                      </button>
                    </li>
                  ))}
              </ul>
            ) : null}

            <label className="crews__field">
              <span>Search a handle</span>
              <input
                type="search"
                autoComplete="off"
                spellCheck={false}
                maxLength={32}
                value={query}
                placeholder="Handle"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>

            {matches.length > 0 ? (
              <ul className="crews__list">
                {matches
                  .filter((match) => normalizeHandle(match.handle) !== viewerHandle)
                  .map((match) => (
                    <li key={match.id} className="crews__member">
                      <span className="crews__memberHandle">
                        {displayHandle(match.handle)}
                      </span>
                      <button
                        type="button"
                        className="crews__button"
                        disabled={busy}
                        onClick={() => void invite(match.id, match.handle)}
                      >
                        Invite
                      </button>
                    </li>
                  ))}
              </ul>
            ) : null}

            {inviteLink ? (
              <div className="crews__startBlock">
                <p className="crews__note">{CREW_INVITE_LINK_NOTE}</p>
                <code className="crews__inviteUrl">{inviteLink}</code>
                <button
                  type="button"
                  className="crews__button"
                  onClick={() => void copyInvite()}
                >
                  {copied ? "Copied" : "Copy the link"}
                </button>
              </div>
            ) : null}
          </section>
        ) : null}

        {joined ? null : <section aria-labelledby="crew-leave-title">
          <h2 id="crew-leave-title" className="crews__title">
            Leaving
          </h2>
          {canLeaveCrew(crew.viewer.role) ? (
            <button
              type="button"
              className="crews__button crews__button--danger"
              disabled={busy}
              onClick={() => void leave()}
            >
              {busy ? "Working…" : "Leave this crew"}
            </button>
          ) : (
            <p className="crews__muted">{CREW_OWNER_LEAVE_NOTE}</p>
          )}
        </section>}
      </>
    );
  })();

  return (
    <>
      <SiteNav active="social" />
      <main className={night ? "crewPage crewPage--night" : "crewPage"} id="main-content">
        {night ? null : <Link className="crewPage__back" href="/social">
          Back to Social
        </Link>}
        {!hosting && identityResolved &&
        status === "ready" &&
        loadedIdentityKey === identityKey &&
        notice?.identityKey === identityKey ? (
          <p className="crews__note" role="status" aria-live="polite">
            {notice.text}
          </p>
        ) : null}
        {!hosting && identityResolved &&
        status === "ready" &&
        loadedIdentityKey === identityKey &&
        problem?.identityKey === identityKey ? (
          <p className="crews__problem" role="alert">
            {problem.text}
          </p>
        ) : null}
        {body}
        {identityResolved && liveLocationSeat
          && (status !== "ready" || loadedIdentityKey !== identityKey || crew?.kind !== "member" || crew.plan.plan.id !== liveLocationSeat.planId) ? (
          <PlanLiveLocation seat={liveLocationSeat} ownerKey={identityKey} stopOnly />
        ) : null}
      </main>
    </>
  );
}
