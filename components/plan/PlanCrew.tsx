"use client";

import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { trackEvent } from "@/lib/analytics";
import { AuthActionSessionError, authedActionFetch } from "@/lib/authedFetch";
import { captureInviteAccount, type InviteAccountGuard } from "@/lib/inviteAccountGuard";
import type { CrewMemberDTO, CrewPresenceStatus } from "@/lib/crew";
import { trackCrewArrivedReceipts } from "@/lib/hostLoopAnalytics";
import { subscribeToPlanCrew } from "@/lib/crewRealtime";
import { displayHandle } from "@/lib/handleDisplay";
import { planAccountGate, planHandleClaimHref, planSignInHref } from "@/lib/planAccountGate";
import { holdPlanInviteJoin, releasePlanInviteJoin } from "@/lib/planInviteJoinHold";
import { safeSessionStorage } from "@/lib/safeStorage";
import { planRouteReady } from "@/lib/planPrivacy";
import { NIGHT_CRAWL_ENGAGE_EVENT } from "@/lib/nightCrawlEngage";
import { isIdentityNudgePending, recordPlanNudgeTrigger } from "@/lib/identityNudge";
import { planStorageAccess } from "@/lib/deviceAccountIdentity";
import { rememberLastCrew } from "@/lib/lastCrew";
import { clearPlanCapability, PLAN_HTTP_ONLY_SESSION, parsePlanCapabilitySnapshot, planCapabilityEvent, readPlanCapabilitySnapshot, restorePlanCapability, writePlanCapability, fetchPlanSeat } from "@/lib/planSessionCapability";
import { clearPersistentPlanMutationKey, persistentPlanMutationKey } from "@/lib/planMutationKey";
import { recordWebPushHighIntentAction } from "@/lib/webPushPrompt";
import AskForInvite from "@/components/plan/AskForInvite";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { discardBody } from "@/lib/responseBody";
import { readPlanMemberResult, useAccountScopedState, usePlanMemberRead } from "@/components/plan/usePlanMemberRead";
import PlanMaybeReplies from "@/components/plan/PlanMaybeReplies";
import { useAccountlessSeat } from "@/components/plan/useGuestPlans";
import { dropPlanInvite, planInviteIsMalformed, usePlanInviteToken } from "@/components/plan/usePlanInviteToken";

/** The server refused this invite for good: not the account, not a full crew, and not a moment to retry. */
function definitiveInviteRefusal(status: number, body: unknown): boolean {
  const code = body && typeof body === "object" ? (body as { code?: unknown }).code : undefined;
  return status >= 400 && status < 500 && ![401, 408, 429].includes(status) && code !== "HANDLE_REQUIRED" && code !== "PLAN_CREW_FULL";
}

/** Codes for an invite that can never seat anybody again. A full crew is not one, because a place can open. */
const DEAD_INVITE_LINES = new Map<unknown, string>([
  ["PLAN_COLLAB_EXPIRED", "This invite has expired."],
  ["PLAN_COLLAB_REPLAYED", "This invite has already been used."],
  ["PLAN_COLLAB_REVOKED", "This invite no longer works."],
  ["PLAN_COLLAB_NOT_FOUND", "This invite no longer works."],
  ["PLAN_INVITE_INVALID", "This invite no longer works."],
]);

function deadInviteLine(status: number, body: unknown): string | undefined {
  if (status === 410) return DEAD_INVITE_LINES.get("PLAN_COLLAB_EXPIRED");
  return body && typeof body === "object" ? DEAD_INVITE_LINES.get((body as { code?: unknown }).code) : undefined;
}

function joinNotice(closed: boolean, cancelled: boolean, invite: string | null, refused: string) {
  if (cancelled && invite) return { text: "This invite link doesn't work." };
  if (closed && invite) return { text: "This night is over, so replies are closed." };
  if (closed) return { text: "Only people on the plan can see this list." };
  if (planInviteIsMalformed(invite)) return { text: "This invite link doesn't work.", alert: true };
  if (invite) return null;
  return { text: refused || "Open the invite link from your host to join.", alert: Boolean(refused) };
}

type PlanJoinRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Join after the mutation key is ready, and drop the join if the account changed. */
export async function submitPlanCrewJoin(
  input: { planId: string; inviteToken: string; userId: string | null },
  guard: InviteAccountGuard = captureInviteAccount(),
  mutationKey: (scope: string, value: unknown) => Promise<string> = (scope, value) => persistentPlanMutationKey(scope, value),
  request: PlanJoinRequest = (url, init) => authedActionFetch(url, init ?? {}, { requiresIdentity: true }),
): Promise<{ response: Response; operationKey: string } | null> {
  const operationScope = `join:${input.planId}`;
  const operationKey = await mutationKey(operationScope, { inviteToken: input.inviteToken, userId: input.userId });
  if (!guard.same()) return null;
  let response: Response;
  try {
    response = await request(`/api/plans/${input.planId}/join`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": operationKey },
      body: JSON.stringify({ inviteToken: input.inviteToken }),
    });
  } catch (error) {
    if (!guard.same()) return null;
    throw error;
  }
  if (!guard.same()) {
    discardBody(response);
    return null;
  }
  return { response, operationKey };
}

const STATUS_LABELS: Record<CrewPresenceStatus, string> = {
  in: "In",
  on_the_way: "On the way",
  here: "Here",
  running_late: "Running late",
  start_without_me: "Can't make it",
};

type PresenceRequestScope = {
  planId: string;
  active: boolean;
  generation: number;
  requestId: number;
  pending: boolean;
  controller: AbortController | null;
  invalidate: (() => void) | null;
};

// §4.10: the server passes only the host display name, never the crew list. The
// full crew (names + presence + size) is fetched on mount from the
// capability-gated /api/plans/[id] and only ever arrives for a valid member.
export default function PlanCrew({ planId, hostName, closed = false, cancelled = false }: { planId: string; hostName: string; closed?: boolean; cancelled?: boolean }) {
  const { user, handle, identityResolved, identityUnavailable, accountRevision } = useAuth();
  const userId = user?.id ?? null;
  const accountIdRef = useRef(userId);
  const session = useViewerSession();
  const accountlessSeat = useAccountlessSeat(planId);
  // A seat goes out under the handle the server read for this account, so the
  // device's stored handle never stands in for it here.
  const account = planAccountGate({
    signedIn: session.signedIn,
    signedOut: session.signedOut,
    identityResolved,
    identityUnavailable,
    handle,
    userId,
    deviceOwner: null,
    deviceHandle: "",
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const presenceScope = useRef<PresenceRequestScope | null>(null);
  const presenceSequence = useRef(0);
  const [presencePending, setPresencePending] = useState<{ planId: string; requestId: number } | null>(null);
  const [sessionCheckedPlanId, setSessionCheckedPlanId] = useState<string | null>(null);
  const [sessionUnavailable, setSessionUnavailable] = useState(false);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [deadInvite, setDeadInvite] = useState("");
  const hashInviteToken = usePlanInviteToken(planId, userId);
  const notice = joinNotice(closed, cancelled, hashInviteToken, deadInvite);
  const tokenEvent = planCapabilityEvent(planId);
  const crewReads = useRef({ issued: 0, settled: 0 });
  const discardCrewReads = useCallback(() => {
    crewReads.current.settled = crewReads.current.issued;
  }, []);
  const liveSeatRevision = useRef(0);
  const [seatRevision, setSeatRevision] = useState(0);
  const statusKey = `pubmax-plan-status:${planId}`;
  const statusEvent = `pubmax-plan-status-change:${planId}`;

  useLayoutEffect(() => {
    const scope: PresenceRequestScope = {
      planId, active: true, generation: 0, requestId: 0, pending: false, controller: null, invalidate: null,
    };
    presenceScope.current = scope;
    // Identical HttpOnly-marker writes still supersede an old request.
    const changed = () => {
      scope.generation += 1;
      discardCrewReads();
      setSeatRevision(++liveSeatRevision.current);
      scope.invalidate?.();
      scope.invalidate = null;
    };
    window.addEventListener(tokenEvent, changed);
    return () => {
      scope.invalidate?.();
      scope.invalidate = null;
      scope.active = false;
      scope.generation += 1;
      scope.controller?.abort();
      window.removeEventListener(tokenEvent, changed);
      if (presenceScope.current === scope) presenceScope.current = null;
    };
  }, [discardCrewReads, planId, tokenEvent]);

  // Derived from sessionStorage so it survives a reload and stays lint-clean
  // (no setState-in-effect) — same external-store pattern as memberToken below.
  const myStatus = useSyncExternalStore<CrewPresenceStatus | "">(
    (onChange) => {
      window.addEventListener("storage", onChange);
      window.addEventListener(statusEvent, onChange);
      return () => {
        window.removeEventListener("storage", onChange);
        window.removeEventListener(statusEvent, onChange);
      };
    },
    () => {
      try {
        const stored = sessionStorage.getItem(statusKey);
        return stored && stored in STATUS_LABELS ? (stored as CrewPresenceStatus) : "";
      } catch {
        return "";
      }
    },
    () => "",
  );

  const rememberStatus = useCallback((status: CrewPresenceStatus | "") => {
    try {
      if (status) sessionStorage.setItem(statusKey, status);
      else sessionStorage.removeItem(statusKey);
    } catch {
      // sessionStorage can be unavailable (private mode); presence still works in-session.
    }
    window.dispatchEvent(new Event(statusEvent));
  }, [statusKey, statusEvent]);
  const capabilitySnapshot = useSyncExternalStore(
    (onChange) => {
      window.addEventListener(tokenEvent, onChange);
      return () => {
        window.removeEventListener(tokenEvent, onChange);
      };
    },
    () => {
      return readPlanCapabilitySnapshot(planId);
    },
    () => "|0|",
  );
  const { token: memberToken, collaborationAuthorized, role } = parsePlanCapabilitySnapshot(capabilitySnapshot);
  const owner = JSON.stringify([planId, userId, accountRevision]);
  const scopeForSeat = (snapshot: string, revision: number) => JSON.stringify([owner, snapshot, revision]);
  const crewScope = scopeForSeat(capabilitySnapshot, seatRevision);
  const [roster, setRoster] = useAccountScopedState<{ scope: string; members: CrewMemberDTO[] }>();
  if (roster && roster.scope !== crewScope) setRoster(null);
  const crew = roster?.scope === crewScope ? roster.members : [];
  const activeScope = useRef<string | null>(null);
  useLayoutEffect(() => {
    activeScope.current = crewScope;
    return () => {
      activeScope.current = null;
      discardCrewReads();
    };
  }, [crewScope, discardCrewReads]);

  const sessionReady = Boolean(memberToken) || sessionCheckedPlanId === planId;
  const restoreAttempt = useRef({ planId, identityResolved, sessionAttempt, attempted: false });

  useEffect(() => {
    const attempt = restoreAttempt.current;
    if (
      attempt.planId !== planId
      || attempt.identityResolved !== identityResolved
      || attempt.sessionAttempt !== sessionAttempt
    ) {
      attempt.planId = planId;
      attempt.identityResolved = identityResolved;
      attempt.sessionAttempt = sessionAttempt;
      attempt.attempted = false;
    }
    if (memberToken || !identityResolved || attempt.attempted) return;
    attempt.attempted = true;
    let active = true;
    void restorePlanCapability(planId)
      .then(() => {
        if (!active) return;
        setSessionUnavailable(false);
        setSessionCheckedPlanId(planId);
      })
      .catch(() => { if (active) setSessionUnavailable(true); });
    return () => { active = false; };
  }, [identityResolved, memberToken, planId, sessionAttempt]);

  useEffect(() => {
    accountIdRef.current = userId;
  }, [userId]);

  useEffect(() => {
    if (!memberToken) return;
    const inviteToken = hashInviteToken;
    if (!inviteToken) return;
    // One guest capability (launch review 3.5): the host's classic link and a
    // one-use private invite both let a guest vote, propose, add a need and
    // check in. A guest seated through the classic link before that rule
    // re-opens it and the redeem route lifts the seat; the server checks the
    // link is still the plan's current one.
    if (collaborationAuthorized || role === "host") {
      dropPlanInvite(planId);
      return;
    }
    const controller = new AbortController();
    fetchPlanSeat(`/api/plans/${planId}/invites/redeem`, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteToken }),
    }, { seat: memberToken })
      .then(async (response) => ({ response, body: await response.json().catch(() => null) }))
      .then(({ response, body }) => {
        if (!response.ok) {
          if (definitiveInviteRefusal(response.status, body)) releasePlanInviteJoin(safeSessionStorage(), planId);
          const dead = deadInviteLine(response.status, body);
          if (dead) {
            if (dropPlanInvite(planId, inviteToken)) setError(dead);
            return;
          }
          if (!controller.signal.aborted) setError(errorMessageFrom(body, "Couldn't load this. Try again."));
          return;
        }
        writePlanCapability(planId, { token: memberToken, collaborationAuthorized: true, role: "guest" });
        // Only the non-secret invite row id may link this event to invite_created.
        // Replay and counting limits live in docs/METRICS_FUNNEL.md section 2.
        if (typeof body?.inviteId === "string" && body.inviteId) {
          trackEvent("invite_redeemed", { inviteId: body.inviteId });
        }
        dropPlanInvite(planId);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Couldn’t check your invite. Reopen the link to try again.");
      });
    return () => controller.abort();
  }, [collaborationAuthorized, hashInviteToken, memberToken, planId, role]);

  const startCrewRead = useCallback(() => ({
    request: ++crewReads.current.issued, access: planStorageAccess("crew"),
  }), []);

  const receiveCrew = useCallback(({ request, access }: ReturnType<typeof startCrewRead>, result: Awaited<ReturnType<typeof readPlanMemberResult>>) => {
    if (!access.sameSession() || (access.owner && (access.owner !== userId || !access.canAccess()))
      || activeScope.current !== crewScope || request <= crewReads.current.settled
      || readPlanCapabilitySnapshot(planId) !== capabilitySnapshot) return;
    // An outage cannot supersede an earlier answer about this seat, including a refusal.
    if (result.state === "unavailable") return;
    crewReads.current.settled = request;
    const body = result.state === "received" ? result.body : null;
    const members = (body as { crew?: CrewMemberDTO[] } | null)?.crew;
    if (!memberToken || !Array.isArray(members)) {
      setRoster(null);
      return;
    }
    setRoster({ scope: crewScope, members });
    if (userId && role === "host" && members.length >= 2) {
      rememberLastCrew(members.map((member) => member.name), planId, userId, access);
    }
  }, [capabilitySnapshot, crewScope, memberToken, planId, role, setRoster, userId]);

  const refetchCrew = useCallback(async () => {
    if (document.visibilityState !== "visible" || activeScope.current !== crewScope) return;
    const pending = startCrewRead();
    receiveCrew(pending, await readPlanMemberResult(planId, "refresh"));
  }, [crewScope, planId, receiveCrew, startCrewRead]);

  const readCrew = useCallback((isActive: () => boolean) => {
    const pending = startCrewRead();
    void readPlanMemberResult(planId).then((result) => {
      if (isActive()) receiveCrew(pending, result);
    });
  }, [planId, receiveCrew, startCrewRead]);
  usePlanMemberRead(planId, readCrew);

  useEffect(() => {
    return subscribeToPlanCrew(planId, refetchCrew, { poll: refetchCrew });
  }, [planId, refetchCrew]);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const inviteToken = hashInviteToken ?? undefined;
    // Bare /plan/{id} must never POST join (invite-only after the IDOR close).
    if (!inviteToken) {
      setError("Open the invite link from your host.");
      return;
    }
    if (account === "pending" || account === "unavailable") return;
    if (account === "sign-in" || account === "claim") {
      if (!holdPlanInviteJoin(safeSessionStorage(), planId, inviteToken, userId, Date.now())) {
        setError("Couldn't save your invite. Sign in, then open the invite link again.");
        return;
      }
      const back = `/plan/${planId}`;
      window.location.assign(account === "sign-in" ? planSignInHref(back) : planHandleClaimHref(back));
      return;
    }
    setPending(true);
    setError("");
    const operationScope = `join:${planId}`;
    accountIdRef.current = userId;
    const guard = captureInviteAccount(() => accountIdRef.current);
    try {
      const submitted = await submitPlanCrewJoin({ planId, inviteToken, userId }, guard);
      if (!submitted) return;
      const { response, operationKey } = submitted;
      const body = await response.json().catch(() => null);
      if (!guard.same()) return;
      if (!response.ok || !body?.memberToken) {
        if (definitiveInviteRefusal(response.status, body)) releasePlanInviteJoin(safeSessionStorage(), planId);
        const dead = deadInviteLine(response.status, body);
        if (dead) {
          if (dropPlanInvite(planId, inviteToken)) setDeadInvite(dead);
          return;
        }
        setError(
          response.status === 401
            ? "Sign in to join."
            : body?.code === "HANDLE_REQUIRED"
              ? "Choose a handle to join."
              : errorMessageFrom(body, "Couldn’t confirm you joined. Tap Join again."),
        );
        return;
      }
      writePlanCapability(planId, { token: body.memberToken, collaborationAuthorized: body.collaborationAuthorized === true, role: "guest" });
      clearPersistentPlanMutationKey(operationScope, operationKey);
      dropPlanInvite(planId);
      setDeadInvite("");
      rememberStatus("in");
      const nextCrew = body.plan?.crew ?? crew;
      if (Array.isArray(body.plan?.crew)) {
        discardCrewReads();
        setRoster({ scope: scopeForSeat(readPlanCapabilitySnapshot(planId), liveSeatRevision.current), members: nextCrew });
      }
      const routeReady = body.plan ? planRouteReady(body.plan) : false;
      const deliveryToken = typeof body.crewCommitted === "string" && body.crewCommitted
        ? body.crewCommitted
        : undefined;
      // The unit is the NIGHT, not the join. The server hands back a delivery
      // token only for the join that first takes this plan's roster to two, so
      // a later join sends nothing. Emitting anyway spent a beacon the ingest
      // route discards, and it is what let one plan report several crew nights.
      if (deliveryToken) {
        trackEvent(
          "crew_committed",
          {
            source: "shared-plan",
            participants: Array.isArray(nextCrew) ? nextCrew.length : 1,
            routeReady,
          },
          { deliveryToken },
        );
      }
      // Identity-first ordering (docs/PROMPT_ORCHESTRATION.md): the account
      // nudge wins the shared moment; push defers to a pending identity nudge.
      recordPlanNudgeTrigger(planId);
      if (!isIdentityNudgePending()) {
        recordWebPushHighIntentAction();
      }
    } catch (caught) {
      if (!guard.same()) return;
      setError(offlineOrMessage(caught instanceof AuthActionSessionError ? caught.message
        : caught instanceof TypeError ? "The connection dropped. Tap Join again."
          : "Couldn’t join. Tap Join again."));
    } finally {
      setPending(false);
    }
  }

  async function updatePresence(status: CrewPresenceStatus) {
    const scope = presenceScope.current;
    if (!memberToken || pending || !scope?.active || scope.planId !== planId || scope.pending || status === myStatus) return;
    const snapshot = readPlanCapabilitySnapshot(planId);
    if (snapshot !== capabilitySnapshot) return;
    const generation = scope.generation;
    const requestId = ++presenceSequence.current;
    const controller = new AbortController();
    scope.requestId = requestId;
    scope.pending = true;
    scope.controller = controller;
    const ownsRequest = () => scope.active && presenceScope.current === scope && scope.requestId === requestId;
    const ownsCapability = () => ownsRequest() && scope.generation === generation
      && readPlanCapabilitySnapshot(planId) === snapshot;
    const previous = myStatus;
    scope.invalidate = () => rememberStatus("");
    const fail = (message: string) => {
      if (!ownsCapability()) return;
      scope.invalidate?.();
      scope.invalidate = null;
      if (ownsCapability()) setError(message);
    };
    setPresencePending({ planId, requestId });
    setError("");
    try {
      rememberStatus(status); // optimistic: reflect the tap on the same frame
      if (!ownsCapability()) return;
      const response = await fetchPlanSeat(`/api/plans/${planId}/presence`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memberToken, status }),
        signal: controller.signal,
      });
      if (!ownsRequest()) { discardBody(response); return; }
      const body = await response.json();
      if (!ownsRequest()) return;
      if (response.status === 401 && body?.code === "PLAN_PRESENCE_REQUIRED"
        && memberToken === PLAN_HTTP_ONLY_SESSION && ownsCapability()) {
        scope.invalidate = null;
        rememberStatus(previous);
        // Status listeners run synchronously. Recheck before clearing authority.
        if (!ownsCapability()) return;
        clearPlanCapability(planId);
        setSessionCheckedPlanId(null);
        setSessionUnavailable(false);
        setSessionAttempt((value) => value + 1);
        setError("Couldn't save your status. Try again.");
        return;
      }
      if (!response.ok) {
        if (ownsCapability() && response.status >= 400 && response.status < 500) {
          scope.invalidate = null;
          rememberStatus(previous);
        }
        fail(errorMessageFrom(body, "Couldn't save your status. Try again."));
        return;
      }
      if (!ownsCapability()) return;
      if (body.crew && activeScope.current === crewScope) {
        discardCrewReads();
        setRoster({ scope: crewScope, members: body.crew });
      }
      scope.invalidate = null;
      // P0 item 7: one verified receipt per arrival band the night has reached.
      trackCrewArrivedReceipts(body.crewArrived);
      if (status === "here") {
        try {
          sessionStorage.removeItem(`pubmax:night-crawl-collapsed:${planId}`);
        } catch {
          // storage-restricted: Night Crawl still receives the engage event
        }
        window.dispatchEvent(new CustomEvent(NIGHT_CRAWL_ENGAGE_EVENT, { detail: { planId } }));
      }
    } catch {
      fail(offlineOrMessage("Couldn’t confirm your status. Tap it again."));
    } finally {
      if (scope.requestId === requestId) {
        scope.pending = false;
        scope.controller = null;
      }
      setPresencePending((current) => current?.requestId === requestId ? null : current);
    }
  }

  if (sessionReady && !memberToken && notice?.alert) {
    return (
      <section id="crew" className="planInviteUnavailable">
        <div role="alert"><h1>{notice.text}</h1></div>
        <AskForInvite />
      </section>
    );
  }

  return (
    <section id="crew" className="planCrew" aria-labelledby={memberToken ? "plan-crew-title" : undefined}>
      {memberToken ? <div className="planCrew__heading">
        <div><h2 id="plan-crew-title">Who&rsquo;s coming</h2></div>
        {crew.length > 0 ? <span>{crew.length}</span> : null}
      </div> : null}

      {!sessionReady && !memberToken ? (
        <p className="planCrew__empty" role="status">
          {sessionUnavailable ? "Couldn't check your place." : "Loading who's coming…"}{" "}
          {sessionUnavailable ? (
            <Button type="button" variant="ghost" onClick={() => {
              setSessionUnavailable(false);
              setSessionAttempt((value) => value + 1);
            }}>Retry</Button>
          ) : null}
        </p>
      ) : !memberToken && notice ? (
        <>
          <p className="planCrew__empty" role="status">{notice.text}</p>
          {!closed ? <AskForInvite /> : null}
        </>
      ) : !memberToken ? (
        <form className="planCrew__join" onSubmit={join}>
          {account === "planner" && handle ? (
            <p>Joining as {displayHandle(handle)}</p>
          ) : null}
          <Button type="submit" size="large" shape="pill" disabled={pending || account === "pending" || account === "unavailable"} aria-describedby={error ? "join-error" : undefined}>
            {account === "sign-in" ? "Sign in to join" : account === "claim" ? "Choose a handle to join" : <><span aria-hidden="true">🍻</span> Join</>}
          </Button>
        </form>
      ) : accountlessSeat ? null : (
        <div className="planCrew__presence" role="group" aria-label="Update your status">
          {(Object.keys(STATUS_LABELS) as CrewPresenceStatus[]).map((status) => (
            <button
              type="button"
              key={status}
              id={status === "running_late" ? "plan-running-late" : undefined}
              disabled={pending || presencePending?.planId === planId}
              aria-pressed={myStatus === status}
              data-active={myStatus === status ? "" : undefined}
              onClick={() => updatePresence(status)}
            >
              {STATUS_LABELS[status]}
            </button>
          ))}
        </div>
      )}

      {!memberToken ? null : crew.length ? (
        <ul className="planCrew__list">
          {crew.map((member, index) => (
            <li key={member.id} style={{ "--i": index } as CSSProperties}>
              <span>{member.name}</span>
              <small data-status={member.status}>{STATUS_LABELS[member.status]}</small>
            </li>
          ))}
          <PlanMaybeReplies planId={planId} isHost={role === "host"} />
        </ul>
      ) : (
        <ul className="planCrew__list">
          <li style={{ "--i": 0 } as CSSProperties}>
            <span>{hostName}</span>
            <small>Host</small>
          </li>
        </ul>
      )}
      {error ? <p id="join-error" className="planComposer__error" role="alert">{error}</p> : null}
    </section>
  );
}
