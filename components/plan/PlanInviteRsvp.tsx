"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { offlineOrMessage } from "@/lib/apiErrorMessage";
import type { PlanState } from "@/lib/plan";

import { formFieldValue } from "@/lib/formFieldValue";
import InvitePassOn from "@/components/plan/InvitePassOn";
import InviteReplyForm from "@/components/plan/InviteReplyForm";
import InviteReplySummary from "@/components/plan/InviteReplySummary";
import KeepNightSheet from "@/components/plan/KeepNightSheet";
import PlanEditModal from "@/components/plan/PlanEditModal";
import { useInviteAccount, useInviteReplay, usePlanCapability } from "@/components/plan/usePlanInviteRsvpState";
import { discardBody } from "@/lib/responseBody";
import { trackEvent } from "@/lib/analytics";
import { AuthActionSessionError, authedActionFetch } from "@/lib/authedFetch";
import { captureInviteAccount, type InviteAccountGuard } from "@/lib/inviteAccountGuard";
import { GUEST_HOST_NAME } from "@/lib/guestPlan";
import { displayHandle } from "@/lib/handleDisplay";
import { nextNightAtPubHref } from "@/lib/nextNightAtPub";
import { usePlanScheduledEnd } from "@/lib/usePlanScheduledEnd";
import { haptic } from "@/lib/nativeHaptics";
import { planHandleClaimHref, planSignInHref } from "@/lib/planAccountGate";
import {
  inviteRsvpDeviceKey,
  isPlanInviteRsvpSummary,
  isRsvpStatus,
  keepDeviceRsvp,
  readDeviceRsvp,
  savedRsvpRow,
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
import { safeLocalStorage } from "@/lib/safeStorage";

// The reply on a Plan's public invite page. A signed-out person replies with a
// first name. A signed-in person replies under their handle. Signing in after a
// tap comes back to finish the reply as the account (lib/planInviteRsvpReturn.ts).
// A failed request stays inline and never takes the invite down.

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
  startTime?: string;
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
        startTime: input.startTime,
        ...(capability ? { inviteToken: input.inviteToken, memberToken: capability.token } : {}),
      }),
    },
  };
}

/** A first-name reply carries no bearer and no Plan seat. */
function postGuestInviteRsvp(inviteToken: string, status: RsvpStatus, name: string, startTime?: string): Promise<Response> {
  return fetch(`/api/invite/${encodeURIComponent(inviteToken)}/rsvp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ status, name, startTime }),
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

const CLOSED_LINE = "This night is over, so replies are closed.";

function replyErrorLine(status: number, code: unknown, hostReply: boolean, isGuest: boolean): string {
  if (isGuest && status === 400) return "Add your first name.";
  if (status === 401) return "Sign in to reply.";
  if (code === "HANDLE_REQUIRED") return "Choose a handle to reply.";
  if (status === 429) return "Too many tries. Wait a minute.";
  if (status === 404) return "This invite link doesn't work.";
  if (code === "PLAN_CLOSED") return CLOSED_LINE;
  if (status === 409) return hostReply ? "You're hosting this plan." : "This guest list is full.";
  return "Couldn't send your reply. Try again.";
}

function hapticForReply(chosen: RsvpStatus): void {
  if (chosen === "going") haptic("selection-kept");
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

type Reply = { status: RsvpStatus; name: string | null };

function replyHeading({ status, name }: Reply): string {
  const line = status === "going" ? "You\u2019re going" : status === "maybe" ? "You might go" : "You can\u2019t go";
  return name ? `${line}, ${name}` : line;
}

/** The reply the guest list holds for this person. A decline is not on that list, so this device keeps it. */
function standingReply(rsvp: PlanInviteRsvpSummary | null, kept: string | null, accountName: string | null): Reply | null {
  const row = rsvp?.guests.find((guest) => accountName ? guest.displayName === accountName : guest.id === kept);
  if (row) return { status: row.status, name: row.displayName.startsWith("@") ? null : row.displayName };
  return kept === "declined" ? { status: "declined", name: null } : null;
}

/** Null when the read fails or is dropped: the list already on the page stays. */
async function fetchReplies(token: string, signal: AbortSignal): Promise<PlanInviteRsvpSummary | null> {
  try {
    const response = await fetch(`/api/invite/${encodeURIComponent(token)}/rsvp`, { cache: "no-store", signal });
    if (!response.ok) { discardBody(response); return null; }
    const data = await response.json() as { summary?: unknown };
    return isPlanInviteRsvpSummary(data.summary) ? data.summary : null;
  } catch {
    return null;
  }
}

type NextPub = { venueId: string; venueName: string; onlyStop: boolean };

function nextNightLink({ venueId, venueName, onlyStop }: NextPub) {
  const href = nextNightAtPubHref(venueId, venueName);
  return href ? (
    <Link<string> className="inviteRsvp__textButton" prefetch={false} href={href}>
      {onlyStop ? "Plan another night here" : `Plan a night at ${venueName}`}
    </Link>
  ) : null;
}

export default function PlanInviteRsvp({
  voting,
  ended = false,
  startTime,
  onTimeConflict,
  token,
  planId,
  title,
  hostHandle,
  initialRsvp,
  anchorVenueId,
  nextPub,
  onSaved,
  actions,
  canPassOn,
  pubs,
  children,
}: {
  token: string;
  planId: string;
  title: string;
  hostHandle: string;
  voting?: boolean | "loading";
  /** The night was over when the page read it, so it takes no more replies. */
  ended?: boolean;
  startTime?: string;
  onTimeConflict?: () => void;
  initialRsvp: PlanInviteRsvpSummary | null;
  anchorVenueId?: string | null;
  nextPub?: NextPub;
  onSaved?: (state: PlanState) => void;
  /** What a person who is coming does next. */
  actions?: ReactNode;
  /** The night has not started and had room for a friend when the page loaded. */
  canPassOn?: boolean;
  pubs?: ReactNode;
  /** When and where. `directionsBelow` is true while `actions` is on the page. */
  children?: (directionsBelow: boolean, answered: boolean) => ReactNode;
}) {
  const pastEnd = usePlanScheduledEnd(startTime);
  // While a time vote is open the night has no fixed time, so it cannot be over.
  const over = voting !== true && (ended || (pastEnd && !voting));
  const [rsvp, setRsvp] = useState(initialRsvp);
  const [retryingReplies, setRetryingReplies] = useState(false);
  const retryController = useRef<AbortController | null>(null);
  useEffect(() => () => retryController.current?.abort(), [token, planId]);
  const readReplies = useCallback(async () => {
    if (retryController.current) return null;
    const controller = new AbortController();
    retryController.current = controller;
    const summary = await fetchReplies(token, controller.signal);
    if (retryController.current === controller) retryController.current = null;
    return controller.signal.aborted ? null : summary;
  }, [token]);
  const retryReplies = useCallback(() => {
    setRetryingReplies(true);
    void readReplies().then((summary) => {
      if (summary) setRsvp(summary);
      setRetryingReplies(false);
    });
  }, [readReplies]);
  // Back from the map paints the page the router kept, which is older than this
  // guest's own reply.
  useEffect(() => {
    if (!readDeviceRsvp(planId, deviceStorage())) return;
    void readReplies().then((summary) => { if (summary) setRsvp(summary); });
  }, [planId, readReplies]);
  const { user, handle, account, accountReady } = useInviteAccount();
  const isGuest = account === "sign-in";
  const [guestName, setGuestName] = useState("");
  const [selectedStatus, setStatus] = useState<RsvpStatus | null>(null);
  const [submittingRsvp, setSubmittingRsvp] = useState(false);
  const [rsvpError, setRsvpError] = useState<string | null>(null);
  const [unsavedReply, setUnsavedReply] = useState<RsvpStatus | null>(null);
  const [rsvpPlanRecovery, setRsvpPlanRecovery] = useState(false);
  const [sentReply, setSentReply] = useState<Reply | null>(null);
  const [changing, setChanging] = useState(false);
  const [offerAccount, setOfferAccount] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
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

  // A guest's own device is the only record of which reply is theirs. Another
  // tab's reply arrives through `storage`, this tab's own through `sentReply`.
  const kept = useSyncExternalStore(
    subscribeDeviceRsvp,
    () => readDeviceRsvp(planId, deviceStorage()),
    () => null,
  );
  const reply = sentReply ?? standingReply(rsvp, kept, accountReady && handle ? displayHandle(handle) : null);
  const status = selectedStatus ?? reply?.status ?? null;
  const { replayTapped, replayMissing, missingReplayNotice, setMissingReplayNotice } = useInviteReplay(token, accountReady, startTime);
  const answered = reply !== null && !changing && !missingReplayNotice ? reply : null;
  const coming = answered !== null && answered.status !== "declined";
  const nextNight = answered && !isHost && nextPub ? nextNightLink(nextPub) : null;

  // The reply form leaves the page once it is sent, so focus goes to the answer.
  useEffect(() => {
    if (sentReply) heading.current?.focus();
  }, [sentReply]);

  useEffect(() => {
    if (memberToken) return;
    void restorePlanCapability(planId, "invite-open").catch(() => undefined);
  }, [memberToken, planId]);

  useEffect(() => {
    viewerId.current = user?.id ?? null;
  }, [user?.id]);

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
          setRemoveError("Couldn't remove that reply. Try again.");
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
        setRemoveError(offlineOrMessage("Couldn't remove that reply. Try again."));
      } finally {
        setRemovingId(null);
      }
    },
    [memberToken, planId, removingId],
  );

  const readAccount = useCallback(() => viewerId.current, []);
  const submitRsvp = useCallback(
    async (chosen: RsvpStatus, started?: InviteAccountGuard, replyName = "") => {
      if (submittingRsvp) return;
      const action = started ?? captureInviteAccount(readAccount);
      if (!action.same()) return;

      retryController.current?.abort();
      setStatus(chosen);
      setSubmittingRsvp(true);
      setRsvpError(null);
      setRsvpPlanRecovery(false);

      try {
        const submitted = isGuest ? { response: await postGuestInviteRsvp(token, chosen, replyName, startTime), capability: null } : await submitInviteRsvpAtMembershipBoundary({
          planId,
          inviteToken: token,
          status: chosen,
          startTime,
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
          if (failure?.code === "PLAN_TIME_VOTE_OPEN" || failure?.code === "PLAN_TIME_CHANGED") {
            setRsvpError("The time changed. Check it and reply again.");
            onTimeConflict?.();
            return;
          }
          const hostReply = submitted.capability?.role === "host" || failure?.code === "PLAN_HOST_CANNOT_RSVP";
          setRsvpError(recoverOnPlan ? "Change your reply on the plan." : replyErrorLine(res.status, failure?.code, hostReply, isGuest));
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
            setRsvpError("Couldn't send your reply. Try again.");
            return;
          }
          hapticForReply(chosen);
          const summary = data.summary;
          const name = isGuest ? replyName.trim() : handle && displayHandle(handle);
          const row = savedRsvpRow(summary, rsvp, kept, name);
          setRsvp(summary);
          setSentReply({ status: chosen, name: isGuest ? name : null });
          setChanging(false);
          // Asked once, after the reply is safely in. It never stands in the way of replying.
          setOfferAccount(isGuest && !kept && chosen !== "declined");
          setMissingReplayNotice(false);
          if (chosen === "declined") keepDeviceRsvp(planId, deviceStorage(), "declined");
          else if (row) keepDeviceRsvp(planId, deviceStorage(), row.id);
          takePendingPlanInviteRsvp(window.location.search, token, safeLocalStorage(), Date.now(), startTime);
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
          setRsvpError("Couldn't send your reply. Try again.");
        }
      } catch (error) {
        if (!action.same()) return;
        setRsvpError(offlineOrMessage(error instanceof AuthActionSessionError ? error.message : "Couldn't send your reply. Try again."));
      } finally {
        setSubmittingRsvp(false);
      }
    },
    [handle, isGuest, kept, memberToken, onTimeConflict, planId, readAccount, role, rsvp, setMissingReplayNotice, startTime, submittingRsvp, token],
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
    if (!accountReady || pendingReplyHandled.current || !replayTapped || voting === "loading") return;
    if (voting || over) {
      pendingReplyHandled.current = true;
      dropPendingReplyFromAddress();
      return;
    }
    const replay = captureInviteAccount(() => viewerId.current);
    if (!replay.same()) return;
    pendingReplyHandled.current = true;
    void submitRsvpRef.current(replayTapped, replay);
  }, [accountReady, over, replayTapped, voting]);

  const openAccountDoor = useCallback(() => {
    let back = `/invite/${encodeURIComponent(token)}`;
    if (isRsvpStatus(status)) {
      back = planInviteRsvpReturnPath(token, status) ?? window.location.pathname;
      const saved = markPlanInviteRsvpDoorTaken(safeLocalStorage(), token, status, Date.now(), startTime);
      if (!saved && !sentReply && unsavedReply !== status) {
        setUnsavedReply(status);
        setRsvpError("This browser can't save your reply while you sign in. You'll need to pick it again after.");
        return;
      }
    }
    window.location.assign(account === "sign-in" ? planSignInHref(back) : planHandleClaimHref(back));
  }, [account, sentReply, startTime, status, token, unsavedReply]);

  const onSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setMissingReplayNotice(false);
      if (account === "claim") {
        openAccountDoor();
        return;
      }
      if (account === "pending" || !isRsvpStatus(status)) return;
      const name = isGuest ? formFieldValue(event.currentTarget, "given-name").trim() : "";
      if (isGuest && !name) {
        setRsvpError("Add your first name.");
        return;
      }
      if (isGuest) setGuestName(name);
      void submitRsvp(status, undefined, name);
    },
    [account, isGuest, openAccountDoor, setMissingReplayNotice, status, submitRsvp],
  );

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
    setSentReply(null);
    setChanging(false);
    setRsvpError(null);
    setUnsavedReply(null);
  }

  const keepAsGuest = () => {
    setOfferAccount(false);
    heading.current?.focus();
    // A closing dialog restores focus to the opener it replaced after this handler.
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => heading.current?.focus());
  };

  return (
    <div className="inviteRsvp" data-awaiting-reply={reply || isHost ? undefined : ""}>
      <header>
        <h1 className="invite__title" ref={heading} tabIndex={-1}>{answered ? replyHeading(answered) : title}</h1>
        {answered && !over ? (
          <button type="button" className="inviteRsvp__textButton" onClick={() => {
            setGuestName((typed) => typed || answered.name || "");
            setChanging(true);
          }}>Change reply</button>
        ) : null}
        {children?.(Boolean(coming && actions), Boolean(answered))}
      </header>

      <div className="inviteRsvp__rows">
        {pubs}
        <InviteReplySummary
          host={answered || hostHandle === GUEST_HOST_NAME ? null : hostHandle}
          rsvp={rsvp} isHost={isHost} removingId={removingId} removeGuest={removeGuest} retry={retryReplies} retrying={retryingReplies}
        />
      </div>

      {removeError ? <p className="inviteRsvp__error" role="status">{removeError}</p> : null}

      {isHost ? <PlanEditModal planId={planId} inviteToken={token} lockedFirstVenueId={anchorVenueId} onSaved={onSaved} /> : null}

      {coming && !voting ? actions : null}
      {canPassOn && voting !== "loading" && !isHost && answered?.status === "going" ? <InvitePassOn token={token} rsvp={rsvp} /> : null}
      {over ? <p className="invite__softNote" role="status">{CLOSED_LINE}</p> : voting || answered || isHost ? null : (
        <InviteReplyForm
          handle={accountReady ? handle : null}
          guest={isGuest ? { name: guestName, onName: setGuestName, onSignIn: openAccountDoor } : null}
          status={status}
          onStatus={setStatus}
          choiceDisabled={statusChoiceDisabled}
          needsHandle={account === "claim"}
          sending={submittingRsvp}
          onCancel={changing ? () => {
            setChanging(false);
            setStatus(null);
            setRsvpError(null);
          } : null}
          onSubmit={onSubmit}
        />
      )}

      {rsvpError || (missingReplayNotice && !over) ? (
        <p className="inviteRsvp__error" role="status">
          {rsvpError ?? "Pick your reply again."}
          {rsvpPlanRecovery ? <> <Link prefetch={false} href={`/plan/${planId}`}>Open the plan</Link></> : null}
        </p>
      ) : null}

      {memberToken && role === "guest" && !rsvpPlanRecovery ? (
        <Link className="inviteRsvp__textButton" prefetch={false} href={`/plan/${planId}`}>Open the plan</Link>
      ) : null}
      {(coming && isGuest && !over) || nextNight ? (
        <div className="invite__actions">
          {coming && isGuest && !over ? (
            <button type="button" className="inviteRsvp__textButton" onClick={openAccountDoor}>Create an account to vote</button>
          ) : null}
          {nextNight}
        </div>
      ) : null}
      {offerAccount && isGuest && coming ? (
        <KeepNightSheet title={title} reply={replyHeading(answered)} onAccount={openAccountDoor} onClose={keepAsGuest} />
      ) : null}
    </div>
  );
}
