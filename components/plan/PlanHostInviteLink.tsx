"use client";

import { Button } from "@/components/ui/button";
import { offlineOrMessage } from "@/lib/apiErrorMessage";

import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";
import { useAuth } from "@/components/auth/authContext";
import { finishPlanActionShare } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";

import { isNativeApp } from "@/lib/nativePlatform";
import { shareLinkViaSheet } from "@/lib/shareSheet";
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
const NOT_IN_CREW_LINE = "Only people on the plan can share it.";
/** Not an answer: the read did not run, which is a different thing to say. */
const INVITE_TOKEN_UNAVAILABLE_LINE = "Couldn’t load your invite link.";

export default function PlanHostInviteLink({ planId, title, text, expanded, children }: {
  planId: string;
  title: string;
  text: string;
  expanded: boolean;
  children: ReactNode;
}) {
  const { user, accountRevision } = useAuth();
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
  const requireAccount = usePlanActionAccount(undefined, undefined, false, isHost);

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
  const sharing = useRef(false);
  const [sheetFailed, setSheetFailed] = useState(false);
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
  }, [memberToken, planId, accountRevision]);

  if (!memberToken) {
    const sessionChecked = sessionCheckedPlanId === planId;
    return (
      <div className="planHostInviteLink" aria-busy={!sessionChecked}>
        <p className="planHostInviteLink__status" role="status">
          {sessionChecked ? NOT_IN_CREW_LINE : "Loading your invite…"}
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
          {retrying ? "Loading your invite…" : "Try again"}
        </Button>
      </div>
    );
  }

  const url = planInviteShareUrl(inviteToken, window.location.href) ?? `${window.location.origin}/invite/${inviteToken}`;
  const useSheet = !sheetFailed && (isNativeApp() || (
    typeof navigator.share === "function" && (!navigator.canShare || navigator.canShare({ title, text, url }))
  ));
  async function sendLink(sheet: boolean) {
    if (sharing.current || rotating || !requireAccount()) return;
    const snapshot = readPlanInviteTokenSnapshot(planId);
    if (parsePlanInviteTokenSnapshot(snapshot).token !== inviteToken) return;
    const owner = rotations.current;
    const isCurrent = () => rotations.current === owner && readPlanInviteTokenSnapshot(planId) === snapshot;
    sharing.current = true;
    setStatus("");
    try {
      if (sheet) {
        const result = await shareLinkViaSheet({ title, text, url, surface: "plan" }, { isCurrent });
        if (!isCurrent()) return;
        if (result === "shared") finishPlanActionShare(safeSessionStorage(), user?.id, planId);
        if (result === "failed") setSheetFailed(true);
        return;
      }
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(url);
      if (!isCurrent()) return;
      finishPlanActionShare(safeSessionStorage(), user?.id, planId);
      setStatus("Link copied.");
      trackEvent("plan_invite_link_copied");
    } catch {
      if (!isCurrent()) return;
      setStatus(
        offlineOrMessage("Couldn't copy the link. Try again.")
      );
    } finally {
      sharing.current = false;
    }
  }

  async function rotateLink() {
    if (sharing.current || rotating) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        "Make a new invite link? The old link will stop working.",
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
      const result = await watcher.rotate(memberToken);
      if (rotations.current !== watcher) return;
      if (result.state === "unconfirmed") {
        setStatus("The link may not have changed. Check it before you share.");
        return;
      }
      if (result.state === "refused") {
        setStatus("Couldn't make a new link. Try again.");
        return;
      }
      if (readPlanInviteTokenSnapshot(planId) !== snapshot) {
        // Two hosts' tabs can rotate concurrently. The server decides which won.
        clearPlanInviteToken(planId);
        await refreshPlanInviteToken(planId);
        return;
      }
      writePlanInviteToken(planId, result.token);
      setStatus("New link ready. The old one no longer works.");
      trackEvent("plan_invite_link_rotated");
    } catch {
      setStatus(
        offlineOrMessage("Couldn't make a new link. Try again.")
      );
    } finally {
      setRotating(false);
    }
  }

  return (
    <>
      <div className="planHostInviteLink">
        <Button type="button" size="large" shape="pill" disabled={rotating} onClick={() => void sendLink(useSheet)}>
          {useSheet ? "Invite friends" : "Copy invite link"}
        </Button>
        <p className="planHostInviteLink__status" role="status">{status}</p>
      </div>
      {children}
      {expanded && useSheet ? (
        <Button type="button" variant="secondary" disabled={rotating} onClick={() => void sendLink(false)}>
          Copy invite link
        </Button>
      ) : null}
      {expanded && isHost ? (
        <Button type="button" variant="secondary" disabled={rotating} onClick={() => void rotateLink()}>
          {rotating ? "Making new link…" : "New link"}
        </Button>
      ) : null}
    </>
  );
}
