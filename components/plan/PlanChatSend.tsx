"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import { Button } from "@/components/ui/button";
import { offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { conversationRowName, type ConversationDTO } from "@/lib/messages";
import { newMessageClientId } from "@/lib/messageComposer";
import { readMessagesInbox } from "@/lib/messagesInboxClient";
import { PLAN_CHAT_SENT_EVENT, planChatHref, readPlanChatSent, rememberPlanChatSent } from "@/lib/planChatSent";
import { normalizeHandle } from "@/lib/profiles";
import { discardBody } from "@/lib/responseBody";
import { safeLocalStorage } from "@/lib/safeStorage";

const SEND_FAILED_LINE = "Could not send the plan. Try again.";

/** The group chat this account sent the plan to, kept across reloads. */
export function usePlanChatSent(planId: string): string | null {
  const ownerId = useAuth().user?.id ?? null;
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener(PLAN_CHAT_SENT_EVENT, onChange);
      window.addEventListener("storage", onChange);
      return () => {
        window.removeEventListener(PLAN_CHAT_SENT_EVENT, onChange);
        window.removeEventListener("storage", onChange);
      };
    },
    () => readPlanChatSent(safeLocalStorage(), ownerId, planId),
    () => null,
  );
}

/**
 * The host sends the plan into one of their group chats as a plan card
 * (an `event` attachment) with the invite link as its text, because a bare
 * plan card cannot join the crew. Then the host lands in that chat. The plan
 * card then leads with "Open the chat" (PlanCard.tsx).
 */
export default function PlanChatSend({ planId, inviteUrl }: { planId: string; inviteUrl: string | null }) {
  const router = useRouter();
  const { user, handle: authHandle } = useAuth();
  const [chats, setChats] = useState<ConversationDTO[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A retry after a lost response reuses the key, so the store keeps one message.
  const pendingSend = useRef<{ scope: string; key: string } | null>(null);
  const handle = normalizeHandle(authHandle ?? "") || normalizeHandle(safeLocalStorage()?.getItem("pubmax_handle") ?? "");
  if (!user || !handle || !inviteUrl) return null;

  const pickChat = async () => {
    setBusy(true);
    setError("");
    try {
      const read = await readMessagesInbox(user.id, handle);
      if (read.status !== 200 || read.degraded) throw new Error("inbox");
      setChats(read.conversations.filter((chat) => chat.kind === "group"));
    } catch {
      setError(offlineOrMessage("Could not load your group chats. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const send = async (chat: ConversationDTO) => {
    setBusy(true);
    setError("");
    const scope = `${user.id}:${planId}:${chat.id}:${inviteUrl}`;
    if (pendingSend.current?.scope !== scope) pendingSend.current = { scope, key: newMessageClientId() };
    const clientMessageId = pendingSend.current.key;
    try {
      const response = await authedActionFetch(`/api/messages/${encodeURIComponent(chat.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "send", handle, body: inviteUrl, planId, clientMessageId }),
      }, { requiresIdentity: true });
      discardBody(response);
      if (!response.ok) throw new Error(String(response.status));
      pendingSend.current = null;
      rememberPlanChatSent(safeLocalStorage(), user.id, planId, chat.id);
      router.push<string>(planChatHref(chat.id, planId));
    } catch {
      setError(offlineOrMessage(SEND_FAILED_LINE));
      setBusy(false);
    }
  };

  return (
    <div className="planChatSend">
      {chats === null ? (
        <Button type="button" variant="secondary" size="large" disabled={busy} aria-busy={busy} onClick={() => void pickChat()}>
          Send to the group chat
        </Button>
      ) : chats.length ? (
        <fieldset className="planChatSend__chats" disabled={busy}>
          <legend>Send it to</legend>
          {chats.map((chat) => (
            <Button key={chat.id} type="button" variant="secondary" size="large" onClick={() => void send(chat)}>
              {conversationRowName(chat, handle)}
            </Button>
          ))}
        </fieldset>
      ) : (
        <p role="status">No group chats yet. Start one in Messages, then send the plan.</p>
      )}
      {error ? <p className="planInviteNext__error" role="status">{error}</p> : null}
    </div>
  );
}
