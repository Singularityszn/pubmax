"use client";

// Contextual native push pre-permission explainer — mounted once at the app
// root (like FirstRunTour) so any plan success path can trigger it via
// recordPlanHighIntentAction() (lib/nativePushPrompt.ts) without needing its
// own copy of this UI. Renders nothing on the server, on the web, or once the
// user has already enabled push or dismissed this occurrence. Action eligibility
// lives in lib/nativePushPrompt.ts (shouldOfferPushPrompt). This component also
// applies the route and shared-budget gates before it presents the two actions.

import { FOCUS_TRAP_EXEMPT_ATTRIBUTE, readStrictModalFocusTrap, serverStrictModalFocusTrap, subscribeStrictModalFocusTrap } from "@/lib/useFocusTrap";

import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

import { registerNativePush } from "@/lib/nativePush";
import { useAuth } from "@/components/auth/authContext";
import { trackEvent } from "@/lib/analytics";
import {
  getPushPromptServerSnapshot,
  getPushPromptVisibleSnapshot,
  markPushPromptDismissed,
  markPushPromptEnabled,
  NATIVE_PUSH_PROMPT_COPY,
  subscribePushPrompt,
} from "@/lib/nativePushPrompt";
import {
  claimPromptBudget,
  hasPromptBudgetFor,
  routeOwnsScreenFoot,
  subscribePromptBudget,
} from "@/lib/promptBudget";

const PUSH_SURFACE = "native-push";
import "./nativePushPrompt.css";

export default function NativePushPrompt(): React.JSX.Element | null {
  const { user } = useAuth();
  const [enabling, setEnabling] = useState(false);
  const pathname = usePathname();
  const visible = useSyncExternalStore(
    subscribePushPrompt,
    getPushPromptVisibleSnapshot,
    getPushPromptServerSnapshot,
  );

  // A route can render before the previous map card releases its prompt gate.
  const hasBudget = useSyncExternalStore(
    subscribePromptBudget,
    () => !routeOwnsScreenFoot(pathname, window.innerWidth)
      && hasPromptBudgetFor(PUSH_SURFACE),
    getPushPromptServerSnapshot,
  );
  const strictModalOpen = useSyncExternalStore(
    subscribeStrictModalFocusTrap,
    readStrictModalFocusTrap,
    serverStrictModalFocusTrap,
  );
  const canShow = visible && hasBudget && !strictModalOpen;

  // Claim the shared one-prompt-per-session budget at the moment it shows
  // (docs/PROMPT_ORCHESTRATION.md).
  useEffect(() => {
    if (canShow) claimPromptBudget(PUSH_SURFACE);
  }, [canShow]);

  if (!canShow) return null;

  async function handleEnable() {
    if (enabling) return;
    setEnabling(true);
    trackEvent("native_push_prompt_enable");
    const registered = await registerNativePush(user?.id ?? null);
    if (registered) markPushPromptEnabled();
    else markPushPromptDismissed();
    setEnabling(false);
  }

  function handleLater() {
    markPushPromptDismissed();
    trackEvent("native_push_prompt_later");
  }

  return (
    <div className="nativePushPrompt nativePushPrompt--permission" {...{ [FOCUS_TRAP_EXEMPT_ATTRIBUTE]: "" }}>
      <div
        className="nativePushPrompt__card"
        role="dialog"
        aria-modal="false"
        aria-labelledby="native-push-prompt-title"
        aria-describedby="native-push-prompt-body"
      >
        <p id="native-push-prompt-title" className="nativePushPrompt__title">
          {NATIVE_PUSH_PROMPT_COPY.title}
        </p>
        <p id="native-push-prompt-body" className="nativePushPrompt__body">
          {NATIVE_PUSH_PROMPT_COPY.body}
        </p>
        <div className="nativePushPrompt__actions">
          <button type="button" className="nativePushPrompt__later pressable" onClick={handleLater}>
            {NATIVE_PUSH_PROMPT_COPY.later}
          </button>
          <button
            type="button"
            className="nativePushPrompt__enable pressable"
            onClick={() => void handleEnable()}
            disabled={enabling}
            aria-busy={enabling}
          >
            {NATIVE_PUSH_PROMPT_COPY.enable}
          </button>
        </div>
      </div>
    </div>
  );
}
