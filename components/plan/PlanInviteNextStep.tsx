"use client";

import Link from "next/link";

import { MY_CRAWLS_PATH } from "@/lib/authorCrawlList";
import { offlineOrMessage } from "@/lib/apiErrorMessage";

// Inevitable post-plan next step: Send on WhatsApp first, Copy invite second.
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

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ResumePlanAction, usePlanActionSignIn } from "@/components/plan/PlanActionSignIn";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { usePlanActionRecovery } from "@/components/plan/usePlanActionAccount";
import { useAuth } from "@/components/auth/authContext";

import PlanHostInviteLink, {
  INVITE_TOKEN_MISSING_LINE,
  INVITE_TOKEN_UNAVAILABLE_LINE,
  NOT_IN_CREW_LINE,
} from "@/components/plan/PlanHostInviteLink";
import { PlanInviteShareBar } from "@/components/plan/PlanVibe";
import { trackEvent } from "@/lib/analytics";
import { openExternalTab } from "@/lib/openExternalTab";
import { planInviteSharePath } from "@/lib/planCrewInviteUrl";
import { finishPlanActionShare } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";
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
import { siteOrigin } from "@/lib/siteUrl";

type PlanInviteNextStepProps = {
  planId: string;
  title: string;
  text: string;
  initialVibeSlug: string | null;
  showSavedLink?: boolean;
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
  text,
  initialVibeSlug,
  showSavedLink,
}: PlanInviteNextStepProps) {
  const { signedIn } = useViewerSession();
  const recoveringOwner = usePlanActionRecovery();
  const { user } = useAuth();
  const userId = user?.id;
  const [slug, setSlug] = useState(initialVibeSlug);
  const [moreOpen, setMoreOpen] = useState(false);
  const [shareError, setShareError] = useState("");
  const { requireAccount, dialog: signInDialog } = usePlanActionSignIn("send", setShareError);
  const [sessionCheckedPlanId, setSessionCheckedPlanId] = useState<string | null>(null);
  const inviteEvent = planInviteTokenEvent(planId);
  const { state: inviteState, token: inviteToken } = parsePlanInviteTokenSnapshot(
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
  }, [memberToken, planId]);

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

  const openWhatsApp = useCallback((afterSignIn = false) => {
    if (!requireAccount()) return;
    if (!inviteToken) return;
    setShareError("");
    const absolute = toAbsoluteUrl(relativeUrl);
    try {
      const href = whatsappShareHref(text, absolute);
      // OAuth returned without a user gesture. A new window would be blocked.
      const opened = afterSignIn ? openExternalTab(href, "_self") : openExternalTab(href);
      if (!opened) {
        setShareError(
          offlineOrMessage("Could not open WhatsApp. Try again.")
        );
        return;
      }
      trackEvent("plan_invite_sent", { channel: "whatsapp" });
      finishPlanActionShare(safeSessionStorage(), userId, planId);
    } catch {
      setShareError(
        offlineOrMessage("Could not open WhatsApp. Try again.")
      );
    }
  }, [inviteToken, relativeUrl, text, requireAccount, userId, planId]);

  // A reader with no crew session is not the host: the WhatsApp slot, the
  // link tools and the "more" controls are theirs alone. One notice, printed
  // once; the host link component below used to print the same sentence a
  // second time (battle test L01).
  if (!memberToken && sessionCheckedPlanId === planId) {
    return (
      <div className="planInviteNext" id="share">
        <p className="planInviteNext__whatsapp planInviteNext__whatsapp--pending" role="status">
          {NOT_IN_CREW_LINE}
        </p>
      </div>
    );
  }

  return (
    <div className="planInviteNext" id="share">
      {showSavedLink && signedIn && role === "host" ? (
        <Link<string> className="planInviteNext__more" href={MY_CRAWLS_PATH} prefetch={false}>
          Plan saved. My crawls
        </Link>
      ) : null}
      {signInDialog}
      <ResumePlanAction ready={Boolean(memberToken && inviteToken)} onReturn={() => openWhatsApp(true)} />
      {inviteToken ? (
        <a
          className="planInviteNext__whatsapp"
          href={signedIn ? whatsappShareHref(text, toAbsoluteUrl(relativeUrl)) : `/login?from=${encodeURIComponent(`/plan/${planId}#share`)}`}
          onClick={(event) => {
            event.preventDefault();
            openWhatsApp();
          }}
          target="_blank"
          rel="noreferrer"
        >
          Send on WhatsApp
        </a>
      ) : (
        <p className="planInviteNext__whatsapp planInviteNext__whatsapp--pending" role="status">
          {!memberToken
            ? "Restoring your invite tools…"
            : inviteState === "unavailable"
              ? INVITE_TOKEN_UNAVAILABLE_LINE
              : inviteState === "missing"
                ? INVITE_TOKEN_MISSING_LINE
                : "Preparing your WhatsApp invite…"}
        </p>
      )}
      {shareError ? (
        <p className="planInviteNext__error" role="status">
          {shareError}
        </p>
      ) : null}
      <PlanHostInviteLink planId={planId} />
      <button
        type="button"
        className="planInviteNext__more"
        aria-expanded={moreOpen}
        aria-label={moreOpen ? "Fewer options for sharing" : "More options for sharing"}
        onClick={() => setMoreOpen((value) => !value)}
      >
        {moreOpen ? "Fewer options" : "More options"}
      </button>
      {moreOpen ? (
        <PlanInviteShareBar
          planId={planId}
          title={title}
          text={text}
          initialVibeSlug={slug}
          inviteToken={inviteToken}
          allowRecovery={recoveringOwner}
        />
      ) : null}
    </div>
  );
}
