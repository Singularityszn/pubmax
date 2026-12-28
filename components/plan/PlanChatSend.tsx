"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import { readInvitationChats } from "@/components/plan/PlanInvitationChats";
import { Button } from "@/components/ui/button";
import { offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { canInviteGroup } from "@/lib/groupNightView";
import { conversationRowName, type ConversationDTO } from "@/lib/messages";
import { newMessageClientId } from "@/lib/messageComposer";
import { readMessagesInbox } from "@/lib/messagesInboxClient";
import {
  PLAN_CHAT_SENT_EVENT,
  planChatHref,
  readLastPlanChatSent,
  readPlanChatSent,
  rememberPlanChatSent,
} from "@/lib/planChatSent";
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
  const { user, handle: authHandle, accountRevision, identityResolved, identityUnavailable } = useAuth();
  const handle = normalizeHandle(authHandle ?? "");
  const ownerId = user?.id ?? null;
  const scope = `${ownerId ?? ""}:${handle}:${accountRevision ?? 0}:${planId}:${inviteUrl ?? ""}`;
  const scopeRef = useRef(scope);
  const [selection, setSelection] = useState<{ scope: string; chats: ConversationDTO[] } | null>(null);
  const [busyScope, setBusyScope] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{ scope: string; message: string } | null>(null);
  const [sentLocally, setSentLocally] = useState<{ ownerId: string; planId: string } | null>(null);
  // A retry after a lost response reuses the key, so the store keeps one message.
  const pendingSend = useRef<{ scope: string; key: string } | null>(null);
  const inboxRequest = useRef<{ scope: string; controller: AbortController } | null>(null);
  const sendRequest = useRef<{ scope: string; controller: AbortController } | null>(null);
  const activeSendScope = useRef<string | null>(null);
  const sentChatId = usePlanChatSent(planId);
  const ready = Boolean(user && handle && identityResolved && !identityUnavailable && inviteUrl);
  const selectedChats = selection?.scope === scope ? selection.chats : null;
  const busy = busyScope === scope;
  const error = errorState?.scope === scope ? errorState.message : "";
  const alreadySent = Boolean(sentChatId || (sentLocally?.ownerId === ownerId && sentLocally.planId === planId));

  useLayoutEffect(() => {
    scopeRef.current = scope;
    return () => {
      if (inboxRequest.current?.scope === scope) {
        inboxRequest.current.controller.abort();
        inboxRequest.current = null;
      }
      if (sendRequest.current?.scope === scope) {
        sendRequest.current.controller.abort();
        sendRequest.current = null;
        activeSendScope.current = null;
        pendingSend.current = null;
      }
    };
  }, [scope]);

  if (!ready || !user || !inviteUrl) return null;

  const pickChat = async () => {
    if (busy || scopeRef.current !== scope) return;
    const controller = new AbortController();
    inboxRequest.current = { scope, controller };
    setBusyScope(scope);
    setErrorState(null);
    try {
      const [read, cards] = await Promise.all([
        readMessagesInbox(user.id, handle, controller.signal),
        alreadySent ? readInvitationChats(planId, handle, controller.signal) : [],
      ]);
      if (scopeRef.current !== scope || controller.signal.aborted) return;
      if (read.status !== 200 || read.degraded) throw new Error("inbox");
      const shared = new Set(cards.map(chat => chat.id));
      setSelection({ scope, chats: read.conversations.filter(chat => chat.id !== sentChatId && !shared.has(chat.id) && canInviteGroup(chat, handle)) });
    } catch {
      if (!controller.signal.aborted && scopeRef.current === scope) {
        setErrorState({ scope, message: offlineOrMessage("Could not load your group chats. Try again.") });
      }
    } finally {
      if (scopeRef.current === scope) setBusyScope((current) => current === scope ? null : current);
      if (inboxRequest.current?.controller === controller) inboxRequest.current = null;
    }
  };

  const send = async (chat: ConversationDTO) => {
    if (busy || activeSendScope.current || scopeRef.current !== scope || chat.id === sentChatId) return;
    if (!selectedChats?.some((candidate) => candidate.id === chat.id && candidate.kind === "group")) return;
    const requestScope = `${scope}:${chat.id}`;
    const controller = new AbortController();
    activeSendScope.current = requestScope;
    sendRequest.current = { scope, controller };
    setBusyScope(scope);
    setErrorState(null);
    if (pendingSend.current?.scope !== requestScope) pendingSend.current = { scope: requestScope, key: newMessageClientId() };
    const clientMessageId = pendingSend.current.key;
    try {
      const response = await authedActionFetch(`/api/messages/${encodeURIComponent(chat.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "send", handle, body: inviteUrl, planId, clientMessageId }),
        signal: controller.signal,
      }, { requiresIdentity: true });
      discardBody(response);
      if (!response.ok) throw new Error(String(response.status));
      if (scopeRef.current !== scope || controller.signal.aborted) return;
      pendingSend.current = null;
      setSelection(null);
      setSentLocally({ ownerId: user.id, planId });
      rememberPlanChatSent(safeLocalStorage(), user.id, planId, chat.id);
      router.push<string>(planChatHref(chat.id, planId));
    } catch {
      if (!controller.signal.aborted && scopeRef.current === scope) {
        setErrorState({ scope, message: offlineOrMessage(SEND_FAILED_LINE) });
      }
    } finally {
      if (activeSendScope.current === requestScope) activeSendScope.current = null;
      if (sendRequest.current?.controller === controller) sendRequest.current = null;
      if (scopeRef.current === scope) setBusyScope((current) => current === scope ? null : current);
    }
  };

  const previousSend = selectedChats && ownerId
    ? readLastPlanChatSent(safeLocalStorage(), ownerId, planId)
    : null;
  const previousGroup = previousSend
    ? selectedChats?.find((chat) => chat.id === previousSend.conversationId && chat.kind === "group") ?? null
    : null;

  return (
    <div className="planChatSend">
      {selectedChats === null ? (
        <Button type="button" variant="secondary" size="large" disabled={busy} aria-busy={busy} onClick={() => void pickChat()}>
          {alreadySent ? "Send to another group" : "Send to the group chat"}
        </Button>
      ) : selectedChats.length ? (
        <fieldset className="planChatSend__chats" disabled={busy}>
          <legend>Everyone in this chat gets the link</legend>
          {previousGroup ? (
            <Button
              type="button"
              variant="secondary"
              size="large"
              aria-label={`Send to ${conversationRowName(previousGroup, handle)} again. Last used for another Plan.`}
              onClick={() => void send(previousGroup)}
            >
              Send to {conversationRowName(previousGroup, handle)} again
            </Button>
          ) : null}
          {selectedChats.filter((chat) => chat.id !== previousGroup?.id).map((chat) => (
            <Button key={chat.id} type="button" variant="secondary" size="large" onClick={() => void send(chat)}>
              {conversationRowName(chat, handle)}
            </Button>
          ))}
        </fieldset>
      ) : (
        <p role="status">{alreadySent ? "No other group chats available." : "No group chats available. Start one in Messages, then send the plan."}</p>
      )}
      {selectedChats && <Button variant="secondary" disabled={busy} onClick={() => setSelection(null)}>Cancel</Button>}
      {error ? <p className="planInviteNext__error" role="status">{error}</p> : null}
    </div>
  );
}
