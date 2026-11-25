"use client";

import { FOCUS_TRAP_EXEMPT_ATTRIBUTE, readStrictModalFocusTrap, serverStrictModalFocusTrap, subscribeStrictModalFocusTrap } from "@/lib/useFocusTrap";

import { offlineOrMessage } from "@/lib/apiErrorMessage";
import { useAuth } from "@/components/auth/authContext";
import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { claimPromptBudget, hasPromptBudgetFor } from "@/lib/promptBudget";
import { registerWebPush } from "@/lib/webPush";
import {
  getWebPushPromptServerSnapshot,
  getWebPushPromptVisibleSnapshot,
  markWebPushPromptDismissed,
  markWebPushPromptEnabled,
  subscribeWebPushPrompt,
} from "@/lib/webPushPrompt";
import "@/components/native/nativePushPrompt.css";

const WEB_PUSH_SURFACE = "web-push";

export default function WebPushPrompt(): React.JSX.Element | null {
  const { user } = useAuth();
  const [pending, setPending] = useState(false);
  const [slowSubscription, setSlowSubscription] = useState(false);
  const [error, setError] = useState("");
  const visible = useSyncExternalStore(
    subscribeWebPushPrompt,
    getWebPushPromptVisibleSnapshot,
    getWebPushPromptServerSnapshot,
  );
  const strictModalOpen = useSyncExternalStore(
    subscribeStrictModalFocusTrap,
    readStrictModalFocusTrap,
    serverStrictModalFocusTrap,
  );
  const canShow = visible && hasPromptBudgetFor(WEB_PUSH_SURFACE) && !strictModalOpen;
  const registrationAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (canShow) claimPromptBudget(WEB_PUSH_SURFACE);
  }, [canShow]);

  useEffect(() => () => {
    registrationAbortRef.current?.abort();
  }, []);

  if (!canShow) return null;

  async function handleEnable() {
    if (pending) return;
    const controller = new AbortController();
    const signal = user ? compositeActionSignal([controller.signal, readProviderAccountSignal()]) : controller.signal;
    registrationAbortRef.current = controller;
    setPending(true);
    setError("");
    try {
      const registered = await registerWebPush(signal, () => setSlowSubscription(true), user ? async (token, signal) => {
        const response = await authedActionFetch("/api/push-tokens", {
          method: "POST", headers: { "content-type": "application/json" }, signal,
          body: JSON.stringify({ token, platform: "web", planUpdates: true }),
        }, { requiresIdentity: true });
        return response.ok;
      } : undefined);
      if (controller.signal.aborted) return;
      if (registered) {
        markWebPushPromptEnabled();
      } else {
        setError(
          offlineOrMessage("Couldn't turn on alerts. Try again.")
        );
      }
    } finally {
      if (registrationAbortRef.current === controller) {
        registrationAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setPending(false);
        setSlowSubscription(false);
      }
    }
  }

  return (
    <div className="nativePushPrompt nativePushPrompt--permission" {...{ [FOCUS_TRAP_EXEMPT_ATTRIBUTE]: "" }}>
      <div
        className="nativePushPrompt__card"
        role="dialog"
        aria-modal="false"
        aria-labelledby="web-push-prompt-title"
        aria-describedby="web-push-prompt-body"
      >
        <p id="web-push-prompt-title" className="nativePushPrompt__title">
          Get the London brief
        </p>
        <p id="web-push-prompt-body" className="nativePushPrompt__body">
          The weather verdict and one sourced pick for tonight. When signed in, changes to Plans you&rsquo;re in too.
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
            onClick={markWebPushPromptDismissed}
            disabled={pending}
          >
            Later
          </button>
          <button
            type="button"
            className="nativePushPrompt__enable pressable"
            onClick={() => void handleEnable()}
            disabled={pending}
          >
            {pending ? (slowSubscription ? "Still setting up notifications..." : "Turning on…") : "Turn on"}
          </button>
        </div>
      </div>
    </div>
  );
}
