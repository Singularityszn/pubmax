"use client";

import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { trackEvent } from "@/lib/analytics";
import { authedActionFetch } from "@/lib/authedFetch";
import { captureInviteAccount, type InviteAccountGuard } from "@/lib/inviteAccountGuard";
import type { CrewMemberDTO, CrewPresenceStatus } from "@/lib/crew";
import { trackCrewArrivedReceipts } from "@/lib/hostLoopAnalytics";
import { subscribeToPlanCrew } from "@/lib/crewRealtime";
import { displayHandle } from "@/lib/handleDisplay";
import { planAccountGate, planHandleClaimHref, planSignInHref } from "@/lib/planAccountGate";
import { isClassicPlanInviteToken, ONE_USE_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";
import { heldPlanInviteJoin, holdPlanInviteJoin, releasePlanInviteJoin } from "@/lib/planInviteJoinHold";
import { safeSessionStorage } from "@/lib/safeStorage";
import { planRouteReady } from "@/lib/planPrivacy";
import { NIGHT_CRAWL_ENGAGE_EVENT } from "@/lib/nightCrawlEngage";
import { isIdentityNudgePending, recordPlanNudgeTrigger } from "@/lib/identityNudge";
import { planStorageAccess } from "@/lib/deviceAccountIdentity";
import { rememberLastCrew } from "@/lib/lastCrew";
import { clearPlanCapability, PLAN_HTTP_ONLY_SESSION, parsePlanCapabilitySnapshot, planCapabilityEvent, readPlanCapabilitySnapshot, restorePlanCapability, writePlanCapability, fetchPlanSeat } from "@/lib/planSessionCapability";
import { clearPersistentPlanMutationKey, persistentPlanMutationKey } from "@/lib/planMutationKey";
import { recordWebPushHighIntentAction } from "@/lib/webPushPrompt";
import { subscribeToAuthFragmentRestored } from "@/lib/authRedirect";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { discardBody } from "@/lib/responseBody";
import { clearPlanMemberProjectionRead, readPlanMemberResult, useAccountScopedState, usePlanMemberRead } from "@/components/plan/usePlanMemberRead";

function readInviteTokenFromHash(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.hash.replace(/^#/, "")).get("invite");
}

/** The hash carries an invite shaped like neither kind (battle test L02). */
function inviteHashIsMalformed(token: string | null): boolean {
  if (token === null) return false;
  if (ONE_USE_PLAN_INVITE_TOKEN_PATTERN.test(token.trim())) return false;
  return !isClassicPlanInviteToken(token);
}

/** The server refused this invite for good: not the account, and not a moment to retry. */
function definitiveInviteRefusal(status: number, body: unknown): boolean {
  const code = body && typeof body === "object" ? (body as { code?: unknown }).code : undefined;
  return status >= 400 && status < 500 && ![401, 408, 429].includes(status) && code !== "HANDLE_REQUIRED";
}

const MALFORMED_INVITE_LINE =
  "This invite link isn't valid. Ask the host for a fresh one.";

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
  start_without_me: "Start without me",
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
export default function PlanCrew({ planId, hostName }: { planId: string; hostName: string }) {
  const { user, handle, identityResolved, identityUnavailable, accountRevision } = useAuth();
  const userId = user?.id ?? null;
  const accountIdRef = useRef(userId);
  const session = useViewerSession();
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
  const [restoredHashVersion, setRestoredHashVersion] = useState(0);
  // Invite in #invite= — bumped by hashchange, auth-fragment restore, and
  // replaceState clears after join/redeem (replaceState does not fire hashchange).
  const [hashInviteToken, setHashInviteToken] = useState<string | null>(null);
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
      clearPlanMemberProjectionRead(planId);
    };
  }, [crewScope, discardCrewReads, planId]);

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
    return subscribeToAuthFragmentRestored(() => {
      setRestoredHashVersion((version) => version + 1);
    });
  }, []);

  useEffect(() => {
    accountIdRef.current = userId;
  }, [userId]);

  useEffect(() => {
    const sync = () => setHashInviteToken(readInviteTokenFromHash() ?? heldPlanInviteJoin(safeSessionStorage(), planId, userId, Date.now()));
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [planId, restoredHashVersion, userId]);

  useEffect(() => {
    if (!memberToken) return;
    const inviteToken = hashInviteToken;
    if (!inviteToken) return;
    const clearInviteHash = () => {
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      releasePlanInviteJoin(safeSessionStorage(), planId);
      setHashInviteToken(null);
    };
    // One guest capability (launch review 3.5): the host's classic link and a
    // one-use private invite both let a guest vote, propose, add a need and
    // check in. A guest seated through the classic link before that rule
    // re-opens it and the redeem route lifts the seat; the server checks the
    // link is still the plan's current one.
    if (collaborationAuthorized || role === "host") {
      clearInviteHash();
      return;
    }
    const controller = new AbortController();
    fetchPlanSeat(`/api/plans/${planId}/invites/redeem`, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${memberToken}` },
      body: JSON.stringify({ inviteToken }),
    })
      .then(async (response) => ({ response, body: await response.json().catch(() => null) }))
      .then(({ response, body }) => {
        if (!response.ok) {
          if (definitiveInviteRefusal(response.status, body)) releasePlanInviteJoin(safeSessionStorage(), planId);
          throw new Error(errorMessageFrom(body, "Could not load crew decisions."));
        }
        writePlanCapability(planId, { token: memberToken, collaborationAuthorized: true, role: "guest" });
        // Only the non-secret invite row id may link this event to invite_created.
        // Replay and counting limits live in docs/METRICS_FUNNEL.md section 2.
        if (typeof body?.inviteId === "string" && body.inviteId) {
          trackEvent("invite_redeemed", { inviteId: body.inviteId });
        }
        clearInviteHash();
      })
      .catch((caught) => {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Could not load crew decisions.");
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
      setError("Open the invite link your host sent.");
      return;
    }
    if (account === "pending" || account === "unavailable") return;
    if (account === "sign-in" || account === "claim") {
      if (!holdPlanInviteJoin(safeSessionStorage(), planId, inviteToken, userId, Date.now())) {
        setError("Your invite could not be saved. After signing in, reopen the invite link your host sent.");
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
        throw new Error(
          response.status === 401
            ? "Sign in to join."
            : body?.code === "HANDLE_REQUIRED"
              ? "Choose a handle to join."
              : errorMessageFrom(body, "Could not join this plan."),
        );
      }
      writePlanCapability(planId, { token: body.memberToken, collaborationAuthorized: body.collaborationAuthorized === true, role: "guest" });
      clearPersistentPlanMutationKey(operationScope, operationKey);
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      releasePlanInviteJoin(safeSessionStorage(), planId);
      setHashInviteToken(null);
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
      setError(caught instanceof Error ? caught.message : "Could not join this plan.");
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
        setError("Couldn't save your status. Tap it again when your crew is back.");
        return;
      }
      if (!response.ok) {
        if (ownsCapability() && response.status >= 400 && response.status < 500) {
          scope.invalidate = null;
          rememberStatus(previous);
        }
        throw new Error(errorMessageFrom(body, "Could not update your status."));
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
        try {
          window.dispatchEvent(new CustomEvent(NIGHT_CRAWL_ENGAGE_EVENT, { detail: { planId } }));
        } catch {
          // Event unavailable
        }
      }
    } catch (caught) {
      if (!ownsCapability()) return;
      scope.invalidate?.();
      scope.invalidate = null;
      if (ownsCapability()) setError(caught instanceof Error ? caught.message : "Could not update your status.");
    } finally {
      if (scope.requestId === requestId) {
        scope.pending = false;
        scope.controller = null;
      }
      setPresencePending((current) => current?.requestId === requestId ? null : current);
    }
  }

  return (
    <section id="crew" className="planCrew" aria-labelledby="plan-crew-title">
      <div className="planCrew__heading">
        <div><h2 id="plan-crew-title">Who&rsquo;s in</h2></div>
        {crew.length > 0 ? <span>{crew.length}</span> : null}
      </div>

      {!sessionReady && !memberToken ? (
        <p className="planCrew__empty" role="status">
          {sessionUnavailable ? "Couldn't open your crew just now." : "Restoring your private crew session…"}
          {sessionUnavailable ? <button type="button" onClick={() => { setSessionUnavailable(false); setSessionAttempt((value) => value + 1); }}>Retry</button> : null}
        </p>
      ) : !memberToken && inviteHashIsMalformed(hashInviteToken) ? (
        <p className="planCrew__empty" role="status">
          {MALFORMED_INVITE_LINE}
        </p>
      ) : !memberToken && !hashInviteToken ? (
        <p className="planCrew__empty" role="status">
          Open the invite link your host sent to join this crew.
        </p>
      ) : !memberToken ? (
        <form className="planCrew__join" onSubmit={join}>
          {account === "planner" && handle ? (
            <p>Joining as {displayHandle(handle)}</p>
          ) : account === "sign-in" || account === "claim" ? (
            <p>You join this crew with your handle.</p>
          ) : null}
          <button type="submit" disabled={pending || account === "pending" || account === "unavailable"} aria-describedby={error ? "join-error" : undefined}>
            {account === "sign-in" ? "Sign in to join" : account === "claim" ? "Choose a handle to join" : "I’m in"}
          </button>
        </form>
      ) : (
        <div className="planCrew__presence" role="group" aria-label="Update your status">
          {(Object.keys(STATUS_LABELS) as CrewPresenceStatus[]).map((status) => (
            <button
              type="button"
              key={status}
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

      {crew.length ? (
        <ul className="planCrew__list">
          {crew.map((member, index) => (
            <li key={member.id} style={{ "--i": index } as CSSProperties}>
              <span>{member.name}</span>
              <small data-status={member.status}>{STATUS_LABELS[member.status]}</small>
            </li>
          ))}
        </ul>
      ) : (
        // Preview: the host is the only name the server will name to a
        // non-member. The rest of the roster arrives once the fetch above
        // confirms a member capability.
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
