"use client";

import { useRouter } from "next/navigation";
import { useEffect, useReducer, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { captionListName, COLLECTION_NAME_LIMIT, listCaption } from "@/lib/chatCollections";
import { canInviteGroup } from "@/lib/groupNightView";
import { groupPickStep } from "@/lib/groupPicks";
import { newMessageClientId } from "@/lib/messageComposer";
import { conversationRowName } from "@/lib/messages";
import { isPubSendBatchKept, keepPubSendBatch, pubSendRow, readPubSendBatch } from "@/lib/pubSendBatch";
import { invalidateMessagesInbox, readMessagesInbox } from "@/lib/messagesInboxClient";
import { sendPubToChat } from "@/lib/sendPubMessage";

export default function SavePubToGroup({ viewer, account, venueId, name, onClose }: {
  viewer: string; account: string; venueId: string; name: string; onClose: () => void;
}) {
  const router = useRouter();
  const [state, dispatch] = useReducer(groupPickStep, { step: "loading" });
  const [list, setList] = useState("");
  const caption = listCaption(list);
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);
  useEffect(() => {
    if (state.step !== "loading") return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, readProviderAccountSignal()]);
    void readMessagesInbox(account, viewer, signal).then(read => {
      if (signal.aborted) return;
      if (read.status !== 200 || read.degraded) dispatch({ type: "error" });
      else dispatch({ type: "loaded", groups: read.conversations.filter(chat => canInviteGroup(chat, viewer)) });
    }).catch(() => { if (!signal.aborted) dispatch({ type: "error" }); });
    return () => controller.abort();
  }, [account, viewer, state.step]);

  // Kept beside the sends to friends, and never mixed with them.
  const groups = `${account}:groups`;
  const unsure = (id: string) => pubSendRow(readPubSendBatch(groups, venueId), id);
  function keep(id: string, clientMessageId: string | null) {
    const rest = Object.entries(readPubSendBatch(groups, venueId)).filter(([chat]) => chat !== id);
    keepPubSendBatch(groups, venueId, Object.fromEntries(clientMessageId
      ? [...rest, [id, { clientMessageId, outcome: "unsure", picked: true, caption }]] : rest));
  }

  async function send() {
    if (sending.current || (state.step !== "confirm" && state.step !== "retry")) return;
    const controller = sending.current = new AbortController();
    const signal = AbortSignal.any([controller.signal, readProviderAccountSignal(), AbortSignal.timeout(15_000)]);
    dispatch({ type: "send" });
    // Written before the pub leaves, so a reload in the middle repeats the same message id.
    const before = unsure(state.chat.id);
    keep(state.chat.id, state.key);
    const result = await sendPubToChat({ viewer, conversationId: state.chat.id, venueId, clientMessageId: state.key, signal, caption });
    if (controller.signal.aborted || (signal.aborted && signal.reason?.name !== "TimeoutError")) return;
    // A refusal now says nothing about an earlier try that may have arrived.
    if (result.outcome === "sent" || (result.outcome === "failed" && !before)) keep(state.chat.id, null);
    if (result.outcome === "sent") {
      invalidateMessagesInbox(viewer);
      router.push(`/messages/${encodeURIComponent(result.conversationId)}`);
      return;
    }
    sending.current = null;
    dispatch({ type: "retry", message: result.outcome === "unsure" ? "They may have it. Trying again won’t send it twice." : result.error });
  }

  return (
    <div className="groupPickForm">
      {state.step === "loading" && <p role="status">Loading groups…</p>}
      {state.step === "unavailable" && <>
        <p role="alert">Couldn’t load your groups.</p>
        <Button variant="secondary" onClick={() => dispatch({ type: "read" })}>Try again</Button>
      </>}
      {state.step === "choose" && <>
        {state.groups.length ? <strong>Choose a group</strong> : <p>No group chats yet. <Link href="/messages">Open messages</Link></p>}
        {state.groups.map(chat => (
          <Button key={chat.id} variant="secondary" onClick={() => {
            const earlier = unsure(chat.id);
            setList(captionListName(earlier?.caption ?? "") ?? "");
            dispatch({ type: "pick", id: chat.id, key: earlier?.clientMessageId ?? newMessageClientId() });
          }}>
            {conversationRowName(chat, viewer)}
          </Button>
        ))}
      </>}
      {"chat" in state && <>
        <p>Send <strong>{name}</strong> to <strong>{conversationRowName(state.chat, viewer)}</strong>?</p>
        <details className="groupCollection">
          <summary>{caption || "Name a shared list"}</summary>
          <label>List name
            <input value={list} onChange={event => setList(event.target.value)}
              maxLength={COLLECTION_NAME_LIMIT} disabled={state.step === "sending" || !!unsure(state.chat.id)}
              placeholder="Summer ideas" autoComplete="off" />
          </label>
          <p>The list name appears in the group message.</p>
        </details>
        {state.step === "retry" && <p role="alert">{state.message}</p>}
        <Button disabled={state.step === "sending"} onClick={() => void send()}>
          {state.step === "sending" ? "Sending…" : state.step === "retry" ? "Try again" : "Send to group"}
        </Button>
      </>}
      {!isPubSendBatchKept(groups, venueId) && <p className="sendPubNote">Don’t reload until you finish. You could send it twice.</p>}
      <Button variant="ghost" disabled={state.step === "sending"} onClick={onClose}>Cancel</Button>
    </div>
  );
}
