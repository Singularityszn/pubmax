"use client";

import { offlineOrMessage } from "@/lib/apiErrorMessage";

// Sort My Night P1 — persistent crew re-invite MVP.
// Surfaces the usual lot remembered from the last plan and shares a
// WhatsApp-first message that names them + the current plan link.
// The shared URL is the public invite page for the classic token, the one
// link every host share sends (launch review 3.5).

import { useState, useSyncExternalStore } from "react";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";
import { useAuth } from "@/components/auth/authContext";
import { finishPlanActionShare } from "@/lib/planSignIn";
import { safeSessionStorage } from "@/lib/safeStorage";

import { trackEvent } from "@/lib/analytics";
import {
  buildLastCrewShareText,
  nextNightCommittedProps,
  readLastCrew,
  subscribeLastCrew,
} from "@/lib/lastCrew";
import { planCrewSharePath, planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import { refreshPlanInviteToken } from "@/lib/planInviteTokenClient";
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
  const requireAccount = usePlanActionAccount();
  const { user } = useAuth();
  const crew = useSyncExternalStore(subscribeLastCrew, readLastCrew, () => null);
  const [status, setStatus] = useState("");
  const tokenEvent = planCapabilityEvent(planId);
  const capabilitySnapshot = useSyncExternalStore(
    (onChange) => {
      window.addEventListener(tokenEvent, onChange);
      return () => window.removeEventListener(tokenEvent, onChange);
    },
    () => readPlanCapabilitySnapshot(planId),
    () => "|0|",
  );
  const { token: memberToken } = parsePlanCapabilitySnapshot(capabilitySnapshot);

  if (!crew || crew.names.length < 2) return null;
  // Don't nudge re-invite for the same plan that produced the roster.
  if (crew.sourcePlanId && crew.sourcePlanId === planId) return null;

  const rosterNames = crew.names;

  async function handleInvite() {
    if (!requireAccount()) return;
    if (!crew) return;
    if (!memberToken) {
      try {
        await restorePlanCapability(planId);
      } catch {
        setStatus("Sign back in on this plan before inviting the usual lot.");
        return;
      }
    }
    // One live token for the whole page: a rotate elsewhere on this screen
    // must not leave this share carrying a link the server already refuses.
    const inviteToken = await refreshPlanInviteToken(planId);
    if (!inviteToken) {
      setStatus("Invite link not ready yet. Try again in a moment.");
      return;
    }
    // The one link every share button sends (launch review 3.5).
    const absoluteUrl = planInviteShareUrl(inviteToken, window.location.href)
      ?? toAbsoluteUrl(planCrewSharePath(planId, inviteToken));
    const message = buildLastCrewShareText({
      names: rosterNames,
      planUrl: absoluteUrl,
      title: planTitle,
    });
    const outcome = await shareNightObject({
      title: planTitle,
      text: message,
      url: absoluteUrl,
      surface: "plan",
    });
    if (outcome === "shared" || outcome === "whatsapp") {
      finishPlanActionShare(safeSessionStorage(), user?.id, planId);
      trackEvent("plan_invite_sent", { channel: outcome === "whatsapp" ? "whatsapp" : "native" });
      trackEvent("next_night_committed", nextNightCommittedProps("crew-reinvite", crew));
      setStatus("Invite ready for the usual lot.");
    } else if (outcome === "failed") {
      try {
        await navigator.clipboard.writeText(message);
        recordShare("plan", "copy");
        finishPlanActionShare(safeSessionStorage(), user?.id, planId);
        trackEvent("plan_invite_link_copied");
        trackEvent("next_night_committed", nextNightCommittedProps("crew-reinvite", crew));
        setStatus("Invite copied. Paste it to the usual lot.");
      } catch {
        setStatus(
          offlineOrMessage("Could not copy invite. Try again.")
        );
      }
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
