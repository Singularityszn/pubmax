"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { claimPromptBudget, hasPromptBudgetFor } from "@/lib/promptBudget";
import { authedActionFetch } from "@/lib/authedFetch";
import { readContributionDoor } from "@/lib/contributionGateStatus";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import {
  CHEAP_PINT_PING_PROMPT_SURFACE,
  getCheapPintPingPromptServerSnapshot,
  getCheapPintPingPromptVisibleSnapshot,
  markCheapPintPingDismissed,
  markCheapPintPingEnabled,
  subscribeCheapPintPingPrompt,
  syncCheapPintPingPromptFromServer,
} from "@/lib/cheapPintPingPrompt";
import { registerWebPush } from "@/lib/webPush";
import "@/components/native/nativePushPrompt.css";

export default function CheapPintPingPrompt(): React.JSX.Element | null {
  const { user } = useAuth();
  const userId = user?.id;
  const [pending, setPending] = useState(false);
  const [slowSubscription, setSlowSubscription] = useState(false);
  const [error, setError] = useState("");
  const visible = useSyncExternalStore(
    subscribeCheapPintPingPrompt,
    getCheapPintPingPromptVisibleSnapshot,
    getCheapPintPingPromptServerSnapshot,
  );
  const canShow = visible && hasPromptBudgetFor(CHEAP_PINT_PING_PROMPT_SURFACE);
  const registrationAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (canShow) claimPromptBudget(CHEAP_PINT_PING_PROMPT_SURFACE);
  }, [canShow]);

  useEffect(() => () => {
    registrationAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    void authedActionFetch("/api/cheap-pint-ping", { signal: controller.signal }, { requiresIdentity: true })
      .then(async (response) => {
        if (controller.signal.aborted) return;
        const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        // A gate in front of the read (the account has not tapped "I'm 18 or
        // over") answers at 200 with a status and no preference, and syncing
        // that as "not enabled, not declined" would erase what this device knows.
        if (!response.ok || readContributionDoor(body)) return;
        syncCheapPintPingPromptFromServer({
          canPrompt: body.canPrompt === true,
          declined: body.declined === true,
          enabled: body.enabled === true,
        });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [userId]);

  if (!canShow) return null;

  async function handleEnable() {
    if (pending) return;
    const controller = new AbortController();
    registrationAbortRef.current = controller;
    setPending(true);
    setError("");
    const token = await registerWebPush(controller.signal, () => setSlowSubscription(true));
    if (registrationAbortRef.current === controller) {
      registrationAbortRef.current = null;
    }
    if (controller.signal.aborted) return;
    setSlowSubscription(false);
    if (!token) {
      setError(
        offlineOrMessage("Couldn't turn on alerts. Try again.")
      );
      setPending(false);
      return;
    }
    const response = await authedActionFetch("/api/cheap-pint-ping", {
      method: "POST",
      body: JSON.stringify({ action: "opt-in", token }),
    }, { requiresIdentity: true });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      setError(errorMessageFrom(body, "Couldn't save that choice. Try again."));
      setPending(false);
      return;
    }
    markCheapPintPingEnabled();
    setPending(false);
  }

  async function handleDecline() {
    if (pending) return;
    setPending(true);
    setError("");
    const response = await authedActionFetch("/api/cheap-pint-ping", {
      method: "POST",
      body: JSON.stringify({ action: "decline" }),
    }, { requiresIdentity: true });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      setError(errorMessageFrom(body, "Couldn't save that choice. Try again."));
      setPending(false);
      return;
    }
    markCheapPintPingDismissed();
    setPending(false);
  }

  return (
    <div className="nativePushPrompt">
      <div
        className="nativePushPrompt__card"
        role="dialog"
        aria-modal="false"
        aria-labelledby="cheap-pint-ping-title"
        aria-describedby="cheap-pint-ping-body"
      >
        <p id="cheap-pint-ping-title" className="nativePushPrompt__title">
          Weekday cheap-pint ping?
        </p>
        <p id="cheap-pint-ping-body" className="nativePushPrompt__body">
          One push at 5pm on a weekday with a listed cheap pint near where your night starts. We&rsquo;ll only ask once.
        </p>
        {error ? (
          <p className="nativePushPrompt__error" role="status">
            {error}
          </p>
        ) : null}
        <div className="nativePushPrompt__actions">
          <button
            type="button"
            className="nativePushPrompt__later pressable"
            onClick={() => void handleDecline()}
            disabled={pending}
          >
            No thanks
          </button>
          <button
            type="button"
            className="nativePushPrompt__enable pressable"
            onClick={() => void handleEnable()}
            disabled={pending}
          >
            {pending ? (slowSubscription ? "Still setting up notifications..." : "Saving…") : "Yes, ping me"}
          </button>
        </div>
      </div>
    </div>
  );
}
