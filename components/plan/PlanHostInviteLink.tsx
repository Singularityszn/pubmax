"use client";

import { Button } from "@/components/ui/button";
import { offlineOrMessage } from "@/lib/apiErrorMessage";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";
import { useAuth } from "@/components/auth/authContext";
import { finishPlanActionShare } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";

import { discardBody } from "@/lib/responseBody";
import { trackEvent } from "@/lib/analytics";
import { planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import {
  clearPlanInviteToken,
  ensurePlanInviteToken,
  parsePlanInviteTokenSnapshot,
  planInviteTokenEvent,
  readPlanInviteTokenSnapshot,
  refreshPlanInviteToken,
  watchInviteRotations,
  writePlanInviteToken,
} from "@/lib/planInviteTokenClient";
import {
  parsePlanCapabilitySnapshot,
  planCapabilityEvent,
  readPlanCapabilitySnapshot,
  restorePlanCapability,
  fetchPlanSeat,
} from "@/lib/planSessionCapability";

// Task: plan-invite-host-ui, deliverable 1. Copy-invite-link surface on the
// Plan management page for any member holding a live capability (host or
// guest — GET /api/plans/[id] already returns inviteToken to both, not just
// the host). Mirrors PlanCrew.tsx's own mount-upgrade idiom: the server page
// only ever holds the privacy-safe preview, so this island restores capability
// client-side and fetches the member-only projection itself. Clipboard idiom
// mirrors PlanCollaborationPanel.tsx's createInvite().
//
// F9: the "New link" rotate control is host-only, gated on the same
// capability snapshot PlanInviteRsvp.tsx already uses for its host-only
// Remove button. Confirm idiom (window.confirm) mirrors
// CrawlStoryOwnerControls.tsx's delete confirmation.
//
// The token itself is NOT this component's to keep (battle test M04): a rotate
// here retired the token the Send on WhatsApp href beside it was still
// carrying. lib/planInviteTokenClient.ts holds the one live token, this
// control writes the rotated one into it, and every share surface follows.

/** An answer: the projection carried no invite token for this reader. */
const INVITE_TOKEN_MISSING_LINE = "Your invite link isn’t ready yet.";
/**
 * A reader with no seat on this plan. One guest capability (launch review
 * 3.5): the host's link is the whole door, and it brings the vote, the swap,
 * the needs and the check-in with it.
 */
export const NOT_IN_CREW_LINE =
  "You're not in the crew yet. Open the invite link from your host to join, vote and check in.";
/** Not an answer: the read did not run, which is a different thing to say. */
const INVITE_TOKEN_UNAVAILABLE_LINE = "Couldn’t read your invite link.";

export default function PlanHostInviteLink({ planId }: { planId: string }) {
  const requireAccount = usePlanActionAccount();
  const { user } = useAuth();
  const tokenEvent = planCapabilityEvent(planId);
  const capabilitySnapshot = useSyncExternalStore(
    (onChange) => {
      window.addEventListener(tokenEvent, onChange);
      return () => window.removeEventListener(tokenEvent, onChange);
    },
    () => readPlanCapabilitySnapshot(planId),
    () => "|0|",
  );
  const { token: memberToken, role } = parsePlanCapabilitySnapshot(capabilitySnapshot);
  const isHost = Boolean(memberToken && role === "host");

  const inviteEvent = planInviteTokenEvent(planId);
  const { state: inviteLoad, token: inviteToken } = parsePlanInviteTokenSnapshot(
    useSyncExternalStore(
      (onChange) => {
        window.addEventListener(inviteEvent, onChange);
        return () => window.removeEventListener(inviteEvent, onChange);
      },
      () => readPlanInviteTokenSnapshot(planId),
      () => "unknown|",
    ),
  );
  const [status, setStatus] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [rotating, setRotating] = useState(false);
  const rotations = useRef<ReturnType<typeof watchInviteRotations> | null>(null);
  const [sessionCheckedPlanId, setSessionCheckedPlanId] = useState<string | null>(null);

  useEffect(() => {
    if (memberToken) return;
    let active = true;
    void restorePlanCapability(planId)
      .catch(() => undefined)
      .finally(() => {
        if (active) setSessionCheckedPlanId(planId);
      });
    return () => {
      active = false;
    };
  }, [memberToken, planId]);

  useEffect(() => {
    if (!memberToken) return;
    const watcher = watchInviteRotations(planId, () => {
      setStatus("");
      void ensurePlanInviteToken(planId);
    });
    rotations.current = watcher;
    void ensurePlanInviteToken(planId);
    return () => {
      rotations.current = null;
      watcher.close();
    };
  }, [memberToken, planId]);

  if (!memberToken) {
    const sessionChecked = sessionCheckedPlanId === planId;
    return (
      <div className="planHostInviteLink" aria-busy={!sessionChecked}>
        <p className="planHostInviteLink__status" role="status">
          {sessionChecked ? NOT_IN_CREW_LINE : "Restoring your invite tools…"}
        </p>
      </div>
    );
  }

  if (inviteLoad === "unknown") return null;

  if (!inviteToken) {
    return (
      <div className="planHostInviteLink">
        <p className="planHostInviteLink__status" role="status">
          {inviteLoad === "unavailable"
            ? INVITE_TOKEN_UNAVAILABLE_LINE
            : INVITE_TOKEN_MISSING_LINE}
        </p>
        <Button
          type="button"
          variant="secondary"
          disabled={retrying}
          onClick={() => {
            setRetrying(true);
            void refreshPlanInviteToken(planId).finally(() => setRetrying(false));
          }}
        >
          {retrying ? "Checking invite link…" : "Try again"}
        </Button>
      </div>
    );
  }

  async function copyLink() {
    if (!requireAccount()) return;
    const snapshot = readPlanInviteTokenSnapshot(planId);
    if (parsePlanInviteTokenSnapshot(snapshot).token !== inviteToken) return;
    // The one link every share button sends, with its canonical host.
    const url = planInviteShareUrl(inviteToken, window.location.href)
      ?? `${window.location.origin}/invite/${inviteToken}`;
    setStatus("");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(url);
      if (readPlanInviteTokenSnapshot(planId) !== snapshot) return;
      finishPlanActionShare(safeSessionStorage(), user?.id, planId);
      setStatus("Invite link copied.");
      trackEvent("plan_invite_link_copied");
    } catch {
      if (readPlanInviteTokenSnapshot(planId) !== snapshot) return;
      setStatus(
        offlineOrMessage("Could not copy invite link. Try again.")
      );
    }
  }

  async function rotateLink() {
    if (rotating) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        "Make a new invite link? The old one stops working straight away, and anyone still holding it won't get in.",
      )
    ) {
      return;
    }
    const watcher = rotations.current;
    if (!watcher) return;
    const snapshot = readPlanInviteTokenSnapshot(planId);
    setRotating(true);
    setStatus("");
    try {
      const res = await fetchPlanSeat(`/api/plans/${planId}/invite-rotate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ memberToken }),
      });
      if (!res.ok) {
        discardBody(res);
        setStatus("Couldn't make a new link.");
        return;
      }
      const data = (await res.json()) as { inviteToken?: string };
      if (data.inviteToken) {
        watcher.announce();
        if (rotations.current !== watcher) return;
        if (readPlanInviteTokenSnapshot(planId) !== snapshot) {
          // Two hosts' tabs can rotate concurrently. The server decides which won.
          clearPlanInviteToken(planId);
          await refreshPlanInviteToken(planId);
          return;
        }
        writePlanInviteToken(planId, data.inviteToken);
        setStatus("New link ready. The old one stopped working.");
        trackEvent("plan_invite_link_rotated");
      }
    } catch {
      setStatus(
        offlineOrMessage("Couldn't make a new link.")
      );
    } finally {
      setRotating(false);
    }
  }

  return (
    <div className="planHostInviteLink">
      <div className="planHostInviteLink__row">
        <button type="button" className="planHostInviteLink__cta pressable" onClick={() => void copyLink()}>
          Copy invite link
        </button>
        {isHost ? (
          <button
            type="button"
            className="planHostInviteLink__rotate pressable"
            disabled={rotating}
            onClick={() => void rotateLink()}
          >
            {rotating ? "Making new link…" : "New link"}
          </button>
        ) : null}
      </div>
      {status ? (
        <p className="planHostInviteLink__status" role="status">
          {status}
        </p>
      ) : null}
    </div>
  );
}
