"use client";

import { offlineOrMessage } from "@/lib/apiErrorMessage";

// Sort My Night P1 — persistent crew re-invite MVP.
// Surfaces the usual lot remembered from the last plan and shares a
// WhatsApp-first message that names them + the current plan link.
// The shared URL is the public invite page for the classic token, the one
// link every host share sends (launch review 3.5).

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";
import { useAuth } from "@/components/auth/authContext";
import { finishPlanActionShare } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";

import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { trackEvent } from "@/lib/analytics";
import {
  buildLastCrewShareText,
  type LastCrew,
  nextNightCommittedProps,
  readLastCrew,
  subscribeLastCrew,
} from "@/lib/lastCrew";
import { planCrewSharePath, planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import {
  parsePlanInviteTokenSnapshot,
  readPlanInviteTokenSnapshot,
  refreshPlanInviteToken,
} from "@/lib/planInviteTokenClient";
import {
  parsePlanCapabilitySnapshot,
  planCapabilityEvent,
  readPlanCapabilitySnapshot,
  restorePlanCapability,
} from "@/lib/planSessionCapability";
import { recordShare, shareNightObject } from "@/lib/shareSheet";

type LastCrewInviteProps = {
  planId: string;
  planTitle: string;
};

function toAbsoluteUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (typeof window === "undefined") return url;
  return new URL(url, window.location.origin).toString();
}

export default function LastCrewInvite({
  planId,
  planTitle,
}: LastCrewInviteProps) {
  const { user } = useAuth();
  const crew = useSyncExternalStore(subscribeLastCrew, readLastCrew, () => null);
  if (!crew || crew.names.length < 2 || crew.sourcePlanId === planId) return null;
  return (
    <CrewShare
      key={JSON.stringify([planId, planTitle, user?.id, crew])}
      planId={planId}
      planTitle={planTitle}
      userId={user?.id}
      crew={crew}
    />
  );
}

function CrewShare({ planId, planTitle, userId, crew }: LastCrewInviteProps & {
  userId?: string;
  crew: LastCrew;
}) {
  const requireAccount = usePlanActionAccount();
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function handleInvite() {
    if (pending || !requireAccount()) return;
    const account = readProviderAccountSignal();
    const seatEvent = planCapabilityEvent(planId);
    let retired = false;
    const retire = () => { retired = true; };
    const sameCrew = () => !retired && mounted.current && !account.aborted && readLastCrew() === crew;
    setPending(true);
    setStatus("");
    try {
      if (!parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId)).token) {
        const restored = await restorePlanCapability(planId).catch(() => null);
        if (!sameCrew()) return;
        if (!restored?.token || !parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId)).token) {
          setStatus("Sign back in on this plan before inviting the usual lot.");
          return;
        }
      }
      // Two different seats can have the same HttpOnly marker.
      window.addEventListener(seatEvent, retire);
      const inviteToken = await refreshPlanInviteToken(planId);
      if (!sameCrew()) return;
      const snapshot = readPlanInviteTokenSnapshot(planId);
      const held = parsePlanInviteTokenSnapshot(snapshot);
      if (!inviteToken || (held.state !== "unknown" && held.token !== inviteToken)) {
        setStatus("Invite link not ready yet. Try again in a moment.");
        return;
      }
      const isCurrent = () => sameCrew() && readPlanInviteTokenSnapshot(planId) === snapshot;
      const absoluteUrl = planInviteShareUrl(inviteToken, window.location.href)
        ?? toAbsoluteUrl(planCrewSharePath(planId, inviteToken));
      const message = buildLastCrewShareText({
        names: crew.names,
        planUrl: absoluteUrl,
        title: planTitle,
      });
      const outcome = await shareNightObject({
        title: planTitle,
        text: message,
        url: absoluteUrl,
        surface: "plan",
      }, { isCurrent });
      if (!isCurrent() || outcome === "cancelled") return;
      if (outcome === "failed") {
        try {
          await navigator.clipboard.writeText(message);
        } catch {
          if (isCurrent()) setStatus(offlineOrMessage("Could not copy invite. Try again."));
          return;
        }
        if (!isCurrent()) return;
        recordShare("plan", "copy");
        trackEvent("plan_invite_link_copied");
        setStatus("Invite copied. Paste it to the usual lot.");
      } else {
        trackEvent("plan_invite_sent", { channel: outcome === "whatsapp" ? "whatsapp" : "native" });
        setStatus("Invite ready for the usual lot.");
      }
      finishPlanActionShare(safeSessionStorage(), userId, planId);
      trackEvent("next_night_committed", nextNightCommittedProps("crew-reinvite", crew));
    } finally {
      window.removeEventListener(seatEvent, retire);
      if (mounted.current) setPending(false);
    }
  }

  return (
    <section className="lastCrewInvite" aria-label="Invite the usual lot">
      <p className="lastCrewInvite__lede">
        Usual lot: <strong>{crew.names.join(", ")}</strong>
      </p>
      <button
        type="button"
        className="lastCrewInvite__cta pressable"
        disabled={pending}
        onClick={() => void handleInvite()}
      >
        Invite the usual lot
      </button>
      {status ? (
        <p className="lastCrewInvite__status" role="status">
          {status}
        </p>
      ) : null}
    </section>
  );
}
