"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import type { PlanState } from "@/lib/plan";

import InviteMapLink, { type InviteMapLinkProps } from "@/components/plan/InviteMapLink";
import InviteReplyForm from "@/components/plan/InviteReplyForm";
import InviteReplySummary from "@/components/plan/InviteReplySummary";
import PlanEditModal from "@/components/plan/PlanEditModal";
import { useInviteAccount, useInviteReplay, usePlanCapability } from "@/components/plan/usePlanInviteRsvpState";
import { discardBody } from "@/lib/responseBody";
import { trackEvent } from "@/lib/analytics";
import { AuthActionSessionError, authedActionFetch } from "@/lib/authedFetch";
import { captureInviteAccount, type InviteAccountGuard } from "@/lib/inviteAccountGuard";
import { displayHandle } from "@/lib/handleDisplay";
import { haptic } from "@/lib/nativeHaptics";
import { planHandleClaimHref, planSignInHref, type PlanAccountGateState } from "@/lib/planAccountGate";
import {
  inviteRsvpDeviceKey,
  isPlanInviteRsvpSummary,
  isRsvpStatus,
  markDeviceRsvpCommitted,
  readDeviceRsvpCommitment,
  type PlanInviteRsvpSummary,
  type RsvpStatus,
} from "@/lib/planInvite";
import {
  markPlanInviteRsvpDoorTaken,
  planInviteRsvpReturnPath,
  takePendingPlanInviteRsvp,
  withoutPlanInviteRsvp,
} from "@/lib/planInviteRsvpReturn";
import {
  clearPlanCapability,
  restorePlanCapability,
  writePlanCapability,
} from "@/lib/planSessionCapability";
import { REACTION_KEYS, REACTION_META, type ReactionKey, type ReactionSummary } from "@/lib/reactions";
import { safeLocalStorage } from "@/lib/safeStorage";

// RSVP + reaction island on a Plan's public invite page. Anyone with the link
// sees the crawl and who's in. A signed-out person replies with a first name. A
// signed-in person replies under their handle. Signing in after a tap comes back
// to finish the reply as the account (lib/planInviteRsvpReturn.ts). Failed
// fetches stay inline and never take the static invite card down.

const RSVP_SAVED_LINE = "RSVP saved.";

function isAccountDoor(account: PlanAccountGateState): boolean {
  return account === "sign-in" || account === "claim";
}

function inviteSubmitDisabled(account: PlanAccountGateState, status: RsvpStatus | null, submitting: boolean): boolean {
  return submitting || account === "pending" || (account !== "claim" && !status);
}

type InviteRsvpCapabilityResponse = {
  memberToken?: unknown;
  role?: unknown;
  collaborationAuthorized?: unknown;
};

type InviteRsvpSubmitCapability = {
  token: string;
  role: "host" | "guest";
};

type InviteRsvpRestore = (
  planId: string,
) => Promise<{ token: string; role: "host" | "guest" | null } | null>;

/** Resolve the HttpOnly-backed role before route choice so a fast host tap stays host-bound. */
export async function resolveInviteRsvpSubmitCapability(
  planId: string,
  currentToken: string,
  currentRole: "host" | "guest" | null,
  restore: InviteRsvpRestore = restorePlanCapability,
): Promise<InviteRsvpSubmitCapability | null> {
  if (currentToken && currentRole) return { token: currentToken, role: currentRole };
  const restored = await restore(planId);
  return restored?.token && restored.role
    ? { token: restored.token, role: restored.role }
    : null;
}

type InviteRsvpPostInput = {
  planId: string;
  inviteToken: string;
  status: RsvpStatus;
  capability: InviteRsvpSubmitCapability | null;
};

type InviteRsvpRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** The account's bearer goes with every reply: the server keys the reply to it. */
const accountRequest: InviteRsvpRequest = (input, init) =>
  authedActionFetch(input, init ?? {}, { requiresIdentity: true });

function inviteRsvpRequestInit(
  input: InviteRsvpPostInput,
  capability: InviteRsvpSubmitCapability | null,
): { url: string; init: RequestInit } {
  return {
    url: capability
      ? `/api/plans/${input.planId}/invite-rsvp`
      : `/api/invite/${encodeURIComponent(input.inviteToken)}/rsvp`,
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        status: input.status,
        ...(capability ? { inviteToken: input.inviteToken, memberToken: capability.token } : {}),
      }),
    },
  };
}

/** A first-name reply carries no bearer and no Plan seat. */
function postGuestInviteRsvp(inviteToken: string, status: RsvpStatus, name: string): Promise<Response> {
  return fetch(`/api/invite/${encodeURIComponent(inviteToken)}/rsvp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status, name }),
  });
}

/** Send one reply and drop it when the captured account changes before the response is usable. */
async function deliverInviteRsvp(
  guard: InviteAccountGuard,
  request: InviteRsvpRequest,
  input: InviteRsvpPostInput,
  capability: InviteRsvpSubmitCapability | null,
): Promise<Response | null> {
  if (!guard.same()) return null;
  const { url, init } = inviteRsvpRequestInit(input, capability);
  let response: Response;
  try {
    response = await request(url, init);
  } catch (error) {
    if (!guard.same()) return null;
    throw error;
  }
  if (!guard.same()) {
    discardBody(response);
    return null;
  }
  return response;
}

/** Send through the member-bound route, falling back only after confirmed revocation. */
export async function postInviteRsvp(
  input: InviteRsvpPostInput,
  request: InviteRsvpRequest = accountRequest,
  readAccount?: () => string | null,
): Promise<{ response: Response; capability: InviteRsvpSubmitCapability | null } | null> {
  const action = captureInviteAccount(readAccount);
  if (!action.same()) return null;
  const first = inviteRsvpRequestInit(input, input.capability);
  let response: Response;
  try {
    response = await request(first.url, first.init);
  } catch (error) {
    if (!action.same()) return null;
    throw error;
  }
  if (!action.same()) {
    discardBody(response);
    return null;
  }
  if (!input.capability || response.status !== 403) {
    return { response, capability: input.capability };
  }
  const error = await response.clone().json().catch(() => null) as { code?: unknown } | null;
  if (!action.same()) {
    discardBody(response);
    return null;
  }
  if (error?.code !== "PLAN_MEMBER_SESSION_REVOKED") {
    return { response, capability: input.capability };
  }

  // The fallback starts after the refusal is known, and it still belongs to that account.
  const fallback = captureInviteAccount(readAccount);
  if (!action.same() || !fallback.same()) {
    discardBody(response);
    return null;
  }
  discardBody(response);
  clearPlanCapability(input.planId);
  const retry = await deliverInviteRsvp(fallback, request, input, null);
  return retry ? { response: retry, capability: null } : null;
}

type InviteRsvpMembershipBoundaryInput = Omit<InviteRsvpPostInput, "capability"> & {
  currentToken: string;
  currentRole: "host" | "guest" | null;
};

export async function submitInviteRsvpAtMembershipBoundary(
  input: InviteRsvpMembershipBoundaryInput,
  restore: InviteRsvpRestore = restorePlanCapability,
  request: InviteRsvpRequest = accountRequest,
  readAccount?: () => string | null,
): Promise<{ response: Response; capability: InviteRsvpSubmitCapability | null } | null> {
  const { currentToken, currentRole, ...postInput } = input;
  const action = captureInviteAccount(readAccount);
  const capability = await resolveInviteRsvpSubmitCapability(
    input.planId,
    currentToken,
    currentRole,
    restore,
  );
  if (!action.same()) return null;
  const posted = await postInviteRsvp({ ...postInput, capability }, request, readAccount);
  if (!posted || !action.same()) {
    if (posted) discardBody(posted.response);
    return null;
  }
  return posted;
}

/** Keep the live Plan authority aligned with the RSVP membership transition. */
export function applyInviteRsvpCapability(
  planId: string,
  status: RsvpStatus,
  currentRole: "host" | "guest" | null,
  response: InviteRsvpCapabilityResponse,
): boolean {
  // A malformed success must never demote host authority.
  if (currentRole === "host") return false;
  if (status !== "going") {
    if (currentRole === "guest") clearPlanCapability(planId);
    return true;
  }
  // One guest capability (launch review 3.5): a Going RSVP through the host's
  // link normally comes back able to collaborate. The server says which, and
  // the client writes exactly what it was told.
  if (
    typeof response.memberToken !== "string"
    || !/^[0-9a-f]{64}$/.test(response.memberToken)
    || response.role !== "guest"
    || typeof response.collaborationAuthorized !== "boolean"
  ) {
    return false;
  }
  writePlanCapability(planId, {
    token: response.memberToken,
    role: "guest",
    collaborationAuthorized: response.collaborationAuthorized,
  });
  return true;
}

/** The crew-night receipt a Going RSVP may carry, or null when absent or malformed. */
export function inviteCrewCommittedReceipt(
  raw: unknown,
): { deliveryToken: string; participants: number; routeReady: boolean } | null {
  if (!raw || typeof raw !== "object") return null;
  const { deliveryToken, participants, routeReady } = raw as Record<string, unknown>;
  if (typeof deliveryToken !== "string" || !deliveryToken) return null;
  if (typeof participants !== "number" || !Number.isInteger(participants)) return null;
  if (typeof routeReady !== "boolean") return null;
  return { deliveryToken, participants, routeReady };
}

function hapticForReply(chosen: RsvpStatus): void {
  if (chosen === "going") haptic("selection-kept");
}

function stampForReply(
  chosen: RsvpStatus,
  summary: PlanInviteRsvpSummary,
  displayName: string | null,
  previous: { id: string; revision: number } | null,
): { id: string; revision: number } | null {
  if (chosen !== "going") return null;
  const guest = summary.guests.find((entry) => entry.displayName === displayName);
  return guest ? { id: guest.id, revision: (previous?.revision ?? 0) + 1 } : null;
}

function deviceStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function subscribeDeviceRsvp(onStoreChange: () => void): () => void {
  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

/** Drop the finished reply from the address so a reload or a share never carries it. */
function dropPendingReplyFromAddress(): void {
  const { pathname, search, hash } = window.location;
  window.history.replaceState(window.history.state, "", `${pathname}${withoutPlanInviteRsvp(search)}${hash}`);
}

export function InviteMapPrompt({
  committedThisVisit,
  rememberedFromDevice,
  declined = false,
  venueIds,
  drink,
}: InviteMapLinkProps & {
  committedThisVisit: boolean;
  rememberedFromDevice: boolean;
  declined?: boolean;
}) {
  // The map link is never gated on the RSVP. Gating it meant a guest who
  // answered and reloaded, came back the next day, answered from another
  // device, or was already Going before the deploy could no longer reach the
  // stops the invite is about. "RSVP saved." is emphasis laid on top of a way
  // out that was always there, not the thing that unlocks it.
  //
  // The two reasons the line shows are one announcement apart. A save made in
  // this visit is news, so it lands as a text change inside a live region that
  // was already mounted and empty - a region inserted together with its own
  // first words is the shape screen readers that watch existing regions miss.
  // A line restored from device memory on arrival is not news, so it is printed
  // outside that region and says nothing. One line is visible either way.
  const savedLine = declined ? "You said you can't go." : RSVP_SAVED_LINE;
  return (
    <div className="inviteRsvp__mapPrompt">
      <p className="inviteRsvp__status" role="status">
        {committedThisVisit ? savedLine : ""}
      </p>
      {!committedThisVisit && rememberedFromDevice ? (
        <p className="inviteRsvp__status">{savedLine}</p>
      ) : null}
      <InviteMapLink venueIds={venueIds} drink={drink} />
    </div>
  );
}

export default function PlanInviteRsvp({
  token,
  planId,
  initialRsvp,
  initialReactions,
  venueIds,
  drink,
  anchorVenueId,
  onSaved,
}: InviteMapLinkProps & {
  token: string;
  planId: string;
  initialRsvp: PlanInviteRsvpSummary | null;
  initialReactions: ReactionSummary;
  anchorVenueId?: string | null;
  onSaved?: (state: PlanState) => void;
}) {
  const [rsvp, setRsvp] = useState(initialRsvp);
  const [retryingReplies, setRetryingReplies] = useState(false);
  const retryController = useRef<AbortController | null>(null);
  useEffect(() => () => retryController.current?.abort(), [token, planId]);
  const retryReplies = useCallback(() => {
    if (retryController.current) return;
    const controller = new AbortController();
    retryController.current = controller;
    setRetryingReplies(true);
    void fetch(`/api/invite/${encodeURIComponent(token)}/rsvp`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) { discardBody(response); return; }
        const data = await response.json() as { summary?: unknown };
        if (!controller.signal.aborted && isPlanInviteRsvpSummary(data.summary)) setRsvp(current => current ?? data.summary as PlanInviteRsvpSummary);
      }).catch(() => undefined).finally(() => {
        if (retryController.current === controller) { retryController.current = null; setRetryingReplies(false); }
      });
  }, [token]);
  const [reactions, setReactions] = useState<ReactionSummary>({ ...initialReactions, mine: [] });
  const { user, handle, account, accountReady } = useInviteAccount();
  const isGuest = account === "sign-in";
  const [guestName, setGuestName] = useState("");
  const [selectedStatus, setStatus] = useState<RsvpStatus | null>(null);
  const [submittingRsvp, setSubmittingRsvp] = useState(false);
  const [rsvpError, setRsvpError] = useState<string | null>(null);
  const [unsavedReply, setUnsavedReply] = useState<RsvpStatus | null>(null);
  const [rsvpPlanRecovery, setRsvpPlanRecovery] = useState(false);
  const [stamp, setStamp] = useState<{ id: string; revision: number } | null>(null);
  const [committedStatus, setCommittedStatus] = useState<RsvpStatus | null>(null);
  const [pendingReaction, setPendingReaction] = useState<ReactionKey | null>(null);
  const [reactionError, setReactionError] = useState<string | null>(null);
  const viewerId = useRef<string | null>(user?.id ?? null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const statusChoiceDisabled = account === "pending" || account === "unavailable";
  const signedInAccountId = user?.id ?? null;
  const [seenAccountId, setSeenAccountId] = useState(signedInAccountId);

  // Host row control only after this browser restores a live host capability
  // for the Plan. Removal hits /api/plans/[id]/invite-rsvp so the path-scoped
  // HttpOnly member cookie authorizes after a hard /invite/[token] open.
  const { memberToken, role, isHost } = usePlanCapability(planId);

  // A guest's own device is the only record we hold of their answer, so a
  // return visit restores the saved emphasis from it. The server snapshot is
  // null because the server knows nothing about this device. Another tab's
  // RSVP arrives through `storage`; this tab's own arrives through `committedStatus`.
  const rsvpRemembered = useSyncExternalStore(
    subscribeDeviceRsvp,
    () => readDeviceRsvpCommitment(planId, deviceStorage()),
    () => null,
  );
  const status = selectedStatus ?? (rsvpRemembered === "declined" ? "declined" : null);
  const lastReply = committedStatus ?? rsvpRemembered;
  const guestReplied = lastReply !== null && lastReply !== "declined";
  const { replayTapped, replayMissing, missingReplayNotice, setMissingReplayNotice } = useInviteReplay(token, accountReady);

  useEffect(() => {
    if (memberToken) return;
    void restorePlanCapability(planId, "invite-open").catch(() => undefined);
  }, [memberToken, planId]);

  useEffect(() => {
    viewerId.current = user?.id ?? null;
    let cancelled = false;
    if (!accountReady) return;
    void (async () => {
      try {
        const res = await accountRequest(
          `/api/invite/${encodeURIComponent(token)}/reactions`,
          { cache: "no-store" },
        );
        if (!res.ok || cancelled) {
          discardBody(res);
          return;
        }
        const data = (await res.json()) as { summary?: ReactionSummary };
        if (data.summary && !cancelled) setReactions(data.summary);
      } catch {
        // Counts from SSR still render; pressed state stays empty until a toggle.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accountReady, planId, token, user?.id]);

  const removeGuest = useCallback(
    async (rsvpId: string) => {
      if (removingId) return;
      setRemovingId(rsvpId);
      setRemoveError(null);
      try {
        const res = await accountRequest(`/api/plans/${planId}/invite-rsvp`, {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ rsvpId, memberToken }),
        });
        if (!res.ok) {
          discardBody(res);
          setRemoveError("Couldn't remove that RSVP.");
          return;
        }
        setRsvp((current) => {
          if (!current) return current;
          const guest = current.guests.find((candidate) => candidate.id === rsvpId);
          if (!guest) return current;
          return {
            counts: { ...current.counts, [guest.status]: Math.max(0, current.counts[guest.status] - 1) },
            guests: current.guests.filter((candidate) => candidate.id !== rsvpId),
          };
        });
      } catch {
        setRemoveError("Couldn't remove that RSVP.");
      } finally {
        setRemovingId(null);
      }
    },
    [memberToken, planId, removingId],
  );

  const readAccount = useCallback(() => viewerId.current, []);
  const submitRsvp = useCallback(
    async (chosen: RsvpStatus, started?: InviteAccountGuard) => {
      if (submittingRsvp) return;
      const action = started ?? captureInviteAccount(readAccount);
      if (!action.same()) return;

      setStatus(chosen);
      setSubmittingRsvp(true);
      setRsvpError(null);
      setRsvpPlanRecovery(false);

      try {
        const submitted = isGuest ? { response: await postGuestInviteRsvp(token, chosen, guestName), capability: null } : await submitInviteRsvpAtMembershipBoundary({
          planId,
          inviteToken: token,
          status: chosen,
          currentToken: memberToken,
          currentRole: role,
        }, (id) => restorePlanCapability(id, "invite-reply"), accountRequest, readAccount);
        if (!submitted || !action.same()) {
          if (submitted) discardBody(submitted.response);
          return;
        }
        const res = submitted.response;
        if (!res.ok) {
          const failure = res.status === 403 || res.status === 409 ? await res.clone().json().catch(() => null) as { code?: unknown } | null : null;
          const recoverOnPlan = submitted.capability?.role === "guest" && failure?.code === "PLAN_INVITE_RSVP_FORBIDDEN";
          setRsvpPlanRecovery(recoverOnPlan);
          discardBody(res);
          setRsvpError(
            recoverOnPlan
              ? "Change your crew status on the plan."
              : isGuest && res.status === 400
              ? "Add your first name."
              : res.status === 401
              ? "Sign in to RSVP."
              : failure?.code === "HANDLE_REQUIRED"
              ? "Choose a handle to RSVP."
              : res.status === 429
              ? "That's a lot of RSVPs. Give it a moment."
              : res.status === 404
                ? "This invite link isn't valid."
                : res.status === 409 && (submitted.capability?.role === "host" || failure?.code === "PLAN_HOST_CANNOT_RSVP")
                  ? "Host is already in this Plan."
                  : res.status === 409
                  ? "This guest list is full."
                  : "Couldn't save that RSVP.",
          );
          return;
        }
        const data = (await res.json()) as {
          summary?: unknown;
          isUpdate?: unknown;
          memberToken?: unknown;
          role?: unknown;
          collaborationAuthorized?: unknown;
          crewCommitted?: unknown;
        };
        if (!action.same()) return;
        if (isPlanInviteRsvpSummary(data.summary)) {
          if (!isGuest && !applyInviteRsvpCapability(planId, chosen, submitted.capability?.role ?? null, data)) {
            setRsvpError("Couldn't save that RSVP.");
            return;
          }
          hapticForReply(chosen);
          const summary = data.summary;
          setStamp((previous) => stampForReply(chosen, summary, isGuest ? guestName.trim() : handle && displayHandle(handle), previous));
          setRsvp(data.summary);
          setCommittedStatus(chosen);
          markDeviceRsvpCommitted(planId, deviceStorage(), chosen);
          takePendingPlanInviteRsvp(window.location.search, token, safeLocalStorage(), Date.now());
          dropPendingReplyFromAddress();
          if (chosen !== "declined") trackEvent("invite_rsvp_submitted", { status: chosen, isUpdate: data.isUpdate === true, replyAs: isGuest ? "guest" : "account" });
          // The night, not the RSVP, is the unit: the server hands back a
          // receipt only for the seat that first takes the roster to the
          // crew-night threshold, the same rule the plan-page join follows.
          const receipt = inviteCrewCommittedReceipt(data.crewCommitted);
          if (receipt) {
            trackEvent(
              "crew_committed",
              { source: "shared-plan", participants: receipt.participants, routeReady: receipt.routeReady },
              { deliveryToken: receipt.deliveryToken },
            );
          }
        } else {
          setRsvpError("Couldn't save that RSVP.");
        }
      } catch (error) {
        if (!action.same()) return;
        setRsvpError(error instanceof AuthActionSessionError ? error.message : "Couldn't save that RSVP.");
      } finally {
        setSubmittingRsvp(false);
      }
    },
    [guestName, handle, isGuest, memberToken, planId, readAccount, role, submittingRsvp, token],
  );

  // Back from sign-in or the handle claim: finish the reply this device tapped,
  // once. A shared link that carries ?rsvp= without that tap sends nothing.
  const pendingReplyHandled = useRef(false);
  const submitRsvpRef = useRef(submitRsvp);
  useEffect(() => {
    submitRsvpRef.current = submitRsvp;
  }, [submitRsvp]);
  useEffect(() => {
    if (replayMissing) dropPendingReplyFromAddress();
  }, [replayMissing]);
  useEffect(() => {
    if (!accountReady || pendingReplyHandled.current || !replayTapped) return;
    const replay = captureInviteAccount(() => viewerId.current);
    if (!replay.same()) return;
    pendingReplyHandled.current = true;
    void submitRsvpRef.current(replayTapped, replay);
  }, [accountReady, replayTapped]);

  const openAccountDoor = useCallback(() => {
    let back = `/invite/${encodeURIComponent(token)}`;
    if (isRsvpStatus(status)) {
      back = planInviteRsvpReturnPath(token, status) ?? window.location.pathname;
      const saved = markPlanInviteRsvpDoorTaken(safeLocalStorage(), token, status, Date.now());
      if (!saved && !committedStatus && unsavedReply !== status) {
        setUnsavedReply(status);
        setRsvpError("Your reply cannot be saved yet. After signing in, pick your reply again. Continue to sign in or choose a handle.");
        return;
      }
    }
    window.location.assign(account === "sign-in" ? planSignInHref(back) : planHandleClaimHref(back));
  }, [account, committedStatus, status, token, unsavedReply]);

  const onSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setMissingReplayNotice(false);
      if (account === "claim") {
        openAccountDoor();
        return;
      }
      if (account === "pending" || !isRsvpStatus(status)) return;
      if (isGuest && !guestName.trim()) {
        setRsvpError("Add your first name.");
        return;
      }
      void submitRsvp(status);
    },
    [account, guestName, isGuest, openAccountDoor, setMissingReplayNotice, status, submitRsvp],
  );

  const toggleReaction = useCallback(
    async (reaction: ReactionKey) => {
      if (pendingReaction) return;
      if (isAccountDoor(account)) {
        const back = `/invite/${encodeURIComponent(token)}`;
        window.location.assign(account === "sign-in" ? planSignInHref(back) : planHandleClaimHref(back));
        return;
      }
      if (!accountReady) return;
      const action = captureInviteAccount(() => viewerId.current);
      setPendingReaction(reaction);
      setReactionError(null);

      try {
        const res = await accountRequest(`/api/invite/${encodeURIComponent(token)}/reactions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reaction }),
        });
        if (!action.same()) {
          discardBody(res);
          return;
        }
        if (!res.ok) {
          discardBody(res);
          setReactionError(res.status === 429 ? "Slow down a moment." : "Couldn't save that reaction.");
          return;
        }
        const data = (await res.json()) as { summary?: ReactionSummary };
        if (!action.same()) return;
        if (data.summary) {
          setReactions(data.summary);
          trackEvent("invite_reaction_toggled", { reaction, active: data.summary.mine.includes(reaction) });
        }
      } catch {
        if (!action.same()) return;
        setReactionError("Couldn't save that reaction.");
      } finally {
        setPendingReaction(null);
      }
    },
    [account, accountReady, pendingReaction, token],
  );

  const reactionKey = `${signedInAccountId ?? ""}:${token}:${accountReady ? "1" : "0"}`;
  const [seenReactionKey, setSeenReactionKey] = useState(reactionKey);
  if (seenAccountId !== signedInAccountId) {
    if (seenAccountId) {
      try {
        deviceStorage()?.removeItem(inviteRsvpDeviceKey(planId));
      } catch {
        // Storage denied. The mounted reply is still cleared below.
      }
    }
    setSeenAccountId(signedInAccountId);
    setStatus(null);
    setCommittedStatus(null);
    setStamp(null);
    setRsvpError(null);
    setUnsavedReply(null);
  }
  if (seenReactionKey !== reactionKey) {
    setSeenReactionKey(reactionKey);
    setReactions((current) => ({ ...current, mine: [] }));
  }

  return (
    <div className="inviteRsvp">
      <InviteReplyForm
        handle={accountReady ? handle : null}
        guest={isGuest ? { name: guestName, onName: setGuestName, onSignIn: openAccountDoor, replied: guestReplied } : null}
        status={status}
        onStatus={setStatus}
        choiceDisabled={statusChoiceDisabled}
        submitDisabled={inviteSubmitDisabled(account, status, submittingRsvp)}
        submitLabel={submittingRsvp ? "Saving…" : account === "claim" ? "Choose a handle to RSVP" : "RSVP"}
        onSubmit={onSubmit}
      />

      {isHost ? <PlanEditModal planId={planId} inviteToken={token} lockedFirstVenueId={anchorVenueId} onSaved={onSaved} /> : null}

      {rsvpError || missingReplayNotice ? (
        <p className="inviteRsvp__error" role="status">
          {rsvpError ?? "Pick your reply again and send it."}
          {rsvpPlanRecovery ? <> <Link prefetch={false} href={`/plan/${planId}`}>Open the plan</Link></> : null}
        </p>
      ) : null}

      <InviteReplySummary rsvp={rsvp} stamp={stamp} isHost={isHost} removingId={removingId} removeGuest={removeGuest} retry={retryReplies} retrying={retryingReplies} />

      {removeError ? (
        <p className="inviteRsvp__error" role="status">
          {removeError}
        </p>
      ) : null}

      {memberToken && role === "guest" && !rsvpPlanRecovery ? (
        <p className="inviteRsvp__planDoor">
          You&apos;re in the crew. Vote, suggest a swap and check in on the plan.{" "}
          <Link prefetch={false} href={`/plan/${planId}`}>Open the plan</Link>
        </p>
      ) : null}

      <InviteMapPrompt
        committedThisVisit={committedStatus !== null}
        rememberedFromDevice={rsvpRemembered !== null}
        declined={lastReply === "declined"}
        venueIds={venueIds}
        drink={drink}
      />

      <div className="inviteRsvp__reactions">
        {REACTION_KEYS.map((key) => {
          const meta = REACTION_META[key];
          const count = reactions.counts[key] || 0;
          const mine = reactions.mine.includes(key);
          return (
            <button
              key={key}
              type="button"
              className="inviteRsvp__reaction"
              aria-pressed={mine}
              aria-label={meta.label}
              disabled={pendingReaction !== null}
              onClick={() => void toggleReaction(key)}
            >
              <span aria-hidden="true">{meta.emoji}</span>
              {count > 0 ? <span>{count}</span> : null}
            </button>
          );
        })}
      </div>

      {reactionError ? (
        <p className="inviteRsvp__error" role="status">
          {reactionError}
        </p>
      ) : null}
    </div>
  );
}
