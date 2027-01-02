"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

import { MY_CRAWLS_PATH } from "@/lib/authorCrawlList";
import { offlineOrMessage } from "@/lib/apiErrorMessage";

// Reuses plan_invite_sent / plan_invite_link_copied from the invite loop.
// The extra share actions stay behind the options button.
//
// ONE LINK (launch review 3.5): WhatsApp, Copy invite link and ShareBar all
// send the absolute /invite/{classicToken} page (lib/planCrewInviteUrl.ts).
// A Going RSVP there seats the guest with the full guest capability, and old
// /plan/{id}#invite= links still join through PlanCrew.
//
// The token comes from lib/planInviteTokenClient.ts, never from a copy this
// component fetched at mount (battle test M04): "New link" in the rotate
// control below used to leave this href pointing at the retired token.

import { Fragment, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ResumePlanAction, usePlanActionSignIn } from "@/components/plan/PlanActionSignIn";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { usePlanActionRecovery } from "@/components/plan/usePlanActionAccount";

import GuestPlanInvitation, { GuestPlanKeyLost } from "@/components/plan/GuestPlanInvitation";
import { useGuestPlans } from "@/components/plan/useGuestPlans";
import { useShareLanding } from "@/components/plan/useShareLanding";
import PlanTimeVote, { useTimeVote } from "@/components/plan/PlanTimeVote";
import "./planInviteNext.css";
import SavedPlanHeading from "@/components/plan/SavedPlanHeading";
import PlanChatSend from "@/components/plan/PlanChatSend";
import PlanInviteMates from "@/components/plan/PlanInviteMates";
import PlanHostInviteLink from "@/components/plan/PlanHostInviteLink";
import { PlanInviteShareBar } from "@/components/plan/PlanVibe";
import { trackEvent } from "@/lib/analytics";
import { isAccountHost, isGuestHost } from "@/lib/guestPlan";
import { guestPlanExpiresAt } from "@/lib/guestPlanNight";
import { describeGuestPlan } from "@/lib/guestPlanDevice";
import { openExternalTab } from "@/lib/openExternalTab";
import { planInviteSharePath } from "@/lib/planCrewInviteUrl";
import {
  clearPlanInviteToken,
  ensurePlanInviteToken,
  parsePlanInviteTokenSnapshot,
  planInviteTokenEvent,
  readPlanInviteTokenSnapshot,
} from "@/lib/planInviteTokenClient";
import {
  parsePlanCapabilitySnapshot,
  planCapabilityEvent,
  readPlanCapabilitySnapshot,
  restorePlanCapability,
} from "@/lib/planSessionCapability";
import { finishPlanActionShare } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";
import { useAuth } from "@/components/auth/authContext";
import { whatsappShareHref } from "@/lib/shareArtifacts";
import { formatPlanStartLabel } from "@/lib/planPresentation";
import { buildPlanInviteShareText, type PlanInviteShareInput } from "@/lib/shareArtifacts";
import { useMemberPlanForShare } from "@/components/plan/useMemberPlanForShare";
import { siteOrigin } from "@/lib/siteUrl";

type PlanInviteNextStepProps = {
  planId: string;
  title: string;
  invite: PlanInviteShareInput;
  initialVibeSlug: string | null;
  /** The plan takes no more joins, so nobody is told to find an invite. */
  closed?: boolean;
  /** The Plan was saved with no account, so only the browser that made it holds its host seat. */
  guestSaved?: boolean;
};

// A crew-join link leaves the site, so it carries a host: the canonical one
// in production (lib/siteUrl.ts), the current origin anywhere else. The anchor
// and the click path share this, because the anchor alone used to carry the
// bare path (Astra plan lane 1.7).
function toAbsoluteUrl(url: string): string {
  if (typeof window === "undefined") return url;
  try {
    const origin = siteOrigin(window.location.href) ?? window.location.origin;
    return new URL(url, origin).toString();
  } catch {
    return url;
  }
}

export default function PlanInviteNextStep({
  planId,
  title,
  invite,
  initialVibeSlug,
  closed,
  guestSaved,
}: PlanInviteNextStepProps) {
  const { signedIn, signedOut } = useViewerSession();
  const recoveringOwner = usePlanActionRecovery();
  const { user, accountRevision } = useAuth();
  const userId = user?.id;
  const [slug, setSlug] = useState(initialVibeSlug);
  const [moreOpen, setMoreOpen] = useState(false);
  const [shareError, setShareError] = useState("");
  const [invitingMates, setInvitingMates] = useState(false);
  const [sessionCheckedPlanId, setSessionCheckedPlanId] = useState<string | null>(null);
  const inviteEvent = planInviteTokenEvent(planId);
  const { token: inviteToken } = parsePlanInviteTokenSnapshot(
    useSyncExternalStore(
      (onChange) => {
        window.addEventListener(inviteEvent, onChange);
        return () => window.removeEventListener(inviteEvent, onChange);
      },
      () => readPlanInviteTokenSnapshot(planId),
      () => "unknown|",
    ),
  );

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
  const kept = useGuestPlans().some((plan) => plan.id === planId);
  const guestHost = isGuestHost({ signedOut, kept, role });
  const accountHost = isAccountHost({ signedIn, kept, role });
  const { requireAccount, dialog } = usePlanActionSignIn("send", setShareError, false, role === "host");
  const memberPlan = useMemberPlanForShare(planId, memberToken, `${user?.id ?? "guest"}:${accountRevision ?? 0}`);
  const canInvite = !closed && accountHost && inviteToken && memberPlan;
  const ballot = useTimeVote(planId, undefined, Boolean(canInvite));
  const landing = useShareLanding(Boolean(inviteToken && memberPlan));
  const fullStart = memberPlan ? formatPlanStartLabel(memberPlan.plan.startTime).replace(", ", " at ") : null;
  const shareText = ballot.options
    ? `${title}. Vote for a time on the invite.`
    : buildPlanInviteShareText(invite, fullStart === "Time to be confirmed" ? null : fullStart);

  useEffect(() => {
    if (memberPlan) describeGuestPlan(planId, memberPlan.plan.title, guestPlanExpiresAt(memberPlan.plan));
  }, [planId, memberPlan]);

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
    // A capability that goes away takes the token with it, so no surface can
    // go on holding a link the reader is no longer a member for.
    if (!memberToken) {
      clearPlanInviteToken(planId);
      return;
    }
    void ensurePlanInviteToken(planId);
    // A later visit must recheck the link, even if this visit’s retry is still in flight.
    return () => clearPlanInviteToken(planId);
  }, [memberToken, planId, accountRevision]);

  useEffect(() => {
    const onTop = (event: Event) => {
      const detail = (event as CustomEvent<{ slug: string | null }>).detail;
      setSlug(detail?.slug ?? null);
    };
    const eventName = `pubmax:plan-vibe-top:${planId}`;
    window.addEventListener(eventName, onTop);
    return () => window.removeEventListener(eventName, onTop);
  }, [planId]);

  // The one link: the public invite page. Bare /plan/{id} cannot join.
  const relativeUrl = planInviteSharePath(inviteToken) ?? `/plan/${planId}`;

  const openWhatsApp = useCallback((resume = false) => {
    if (!requireAccount()) return;
    if (!inviteToken) return;
    setShareError("");
    const absolute = toAbsoluteUrl(relativeUrl);
    try {
      const opened = openExternalTab(whatsappShareHref(shareText, absolute), resume ? "_self" : undefined);
      if (!opened) {
        setShareError(
          offlineOrMessage("Couldn't open WhatsApp. Try again.")
        );
        return;
      }
      trackEvent("plan_invite_sent", { channel: "whatsapp" });
      finishPlanActionShare(safeSessionStorage(), userId, planId);
    } catch {
      setShareError(
        offlineOrMessage("Couldn't open WhatsApp. Try again.")
      );
    }
  }, [inviteToken, relativeUrl, shareText, requireAccount, userId, planId]);

  if (!memberToken && sessionCheckedPlanId === planId) {
    return (
      <GuestPlanKeyLost planId={planId}>
        {guestSaved && !closed ? (
          <p className="planInviteNext__whatsapp planInviteNext__whatsapp--pending" role="status">
            Made it yourself? Open it in the browser you used.
          </p>
        ) : null}
      </GuestPlanKeyLost>
    );
  }

  return (
    <div className="planInviteNext" id="share" data-landing={landing && role === "host" ? "" : undefined}>
      {dialog}
      <ResumePlanAction ready={Boolean(inviteToken && memberToken)} onReturn={() => openWhatsApp(true)} />
      {landing && memberPlan && role === "host" ? (
        <SavedPlanHeading state={memberPlan} when={ballot.options ? "Vote on a time" : fullStart} />
      ) : null}
      <PlanHostInviteLink planId={planId} title={title} text={shareText} expanded={moreOpen}>
        {inviteToken ? (
          <>
            <Button asChild variant="secondary" size="large" shape="pill">
              <a
                className="planInviteNext__whatsapp"
                href={signedIn || guestHost ? whatsappShareHref(shareText, toAbsoluteUrl(relativeUrl)) : `/login?from=${encodeURIComponent(`/plan/${planId}#share`)}`}
                onClick={(event) => {
                  event.preventDefault();
                  openWhatsApp();
                }}
                target="_blank"
                rel="noreferrer"
              >
                Send on WhatsApp
              </a>
            </Button>
            {shareError ? (
              <p className="planInviteNext__error" role="status">
                {shareError}
              </p>
            ) : null}
            <button
              type="button"
              className="planInviteNext__more"
              aria-expanded={moreOpen}
              aria-label={moreOpen ? "Fewer options" : "More options"}
              onClick={() => setMoreOpen((value) => !value)}
            >
              {moreOpen ? "Fewer options" : "More options"}
            </button>
          </>
        ) : <p role="status">Loading your invite…</p>}
      </PlanHostInviteLink>
      {guestHost ? <GuestPlanInvitation planId={planId} /> : null}
      <div className="planInviteNext__tools" hidden={!moreOpen && !invitingMates}>
        {accountHost ? (
          <PlanChatSend planId={planId} inviteUrl={inviteToken ? toAbsoluteUrl(relativeUrl) : null} />
        ) : null}
        {!closed && accountHost ? (
          <Link<string> className="planInviteNext__more" href={MY_CRAWLS_PATH} prefetch={false}>
            My crawls
          </Link>
        ) : null}
        {canInvite ? (
          <Fragment key={`${userId ?? "guest"}:${planId}:${inviteToken}`}>
            <PlanTimeVote ballot={ballot} planId={planId} startTime={memberPlan.plan.startTime} />
            <PlanInviteMates
              state={memberPlan}
              inviteToken={inviteToken}
              link={toAbsoluteUrl(relativeUrl)}
              open={invitingMates}
              voting={!!ballot.options}
              onOpenChange={setInvitingMates}
            />
          </Fragment>
        ) : null}
      </div>
      {moreOpen ? (
        <PlanInviteShareBar
          planId={planId}
          title={title}
          text={shareText}
          initialVibeSlug={slug}
          inviteToken={inviteToken}
          allowRecovery={recoveringOwner}
          host={role === "host"}
        />
      ) : null}
    </div>
  );
}
