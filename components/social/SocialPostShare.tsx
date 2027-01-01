"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { useAuth } from "@/components/auth/authContext";
import { authedActionFetch, authedFetch } from "@/lib/authedFetch";
import { newMessageClientId } from "@/lib/messageComposer";
import { conversationAcceptsMessages, conversationRowName, type ConversationDTO } from "@/lib/messages";
import { isNativeApp } from "@/lib/nativePlatform";
import { shareViaNativeSheet } from "@/lib/nativeShare";
import { discardBody } from "@/lib/responseBody";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { socialPostPermalink } from "@/lib/socialPostPermalink";
import { isUserCancelledShare } from "@/lib/venueShare";

function postUrl(postId: string): string {
  const origin = isNativeApp() ? PRODUCTION_SITE_ORIGIN : window.location.origin;
  return new URL(socialPostPermalink(postId), origin).href;
}

function ShareToChat({ postId, handle }: { postId: string; handle: string }) {
  const [conversations, setConversations] = useState<ConversationDTO[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const id = useId();
  const requestKeys = useRef(new Map<string, string>());
  const currentSend = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void authedFetch("/api/messages", { signal: controller.signal }, { requiresIdentity: true })
      .then(async (response) => {
        if (!response.ok) { discardBody(response); throw new Error(); }
        const result = await response.json() as { conversations?: ConversationDTO[]; status?: string };
        if (!Array.isArray(result.conversations) || result.status === "degraded") throw new Error();
        if (!controller.signal.aborted) setConversations(result.conversations.filter(conversationAcceptsMessages));
      })
      .catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => {
      controller.abort();
      currentSend.current?.abort();
    };
  }, [attempt]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || currentSend.current) return;
    const controller = new AbortController();
    currentSend.current = controller;
    setSending(true);
    setNotice("");
    const clientMessageId = requestKeys.current.get(selected) ?? newMessageClientId();
    requestKeys.current.set(selected, clientMessageId);
    try {
      const response = await authedActionFetch(`/api/messages/${encodeURIComponent(selected)}`, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send", handle, body: socialPostPermalink(postId), clientMessageId }),
      }, { requiresIdentity: true });
      discardBody(response);
      if (!response.ok) throw new Error();
      if (controller.signal.aborted) return;
      requestKeys.current.delete(selected);
      setNotice("Post link sent.");
      setSelected("");
    } catch {
      if (!controller.signal.aborted) setNotice("Couldn't send that link. Try again.");
    } finally {
      currentSend.current = null;
      if (!controller.signal.aborted) setSending(false);
    }
  }

  if (loadError) return (
    <div role="alert">
      Couldn&rsquo;t load chats.{" "}
      <button type="button" onClick={() => { setLoadError(false); setAttempt((value) => value + 1); }}>Retry</button>
    </div>
  );
  if (!conversations) return <p role="status">Loading chats…</p>;
  if (conversations.length === 0) return <p>No chats yet.</p>;

  return (
    <form className="socialPostShare__chat" onSubmit={(event) => void send(event)}>
      <label htmlFor={id}>Choose a chat</label>
      <select id={id} value={selected} onChange={(event) => setSelected(event.currentTarget.value)} disabled={sending}>
        <option value="">Select a chat</option>
        {conversations.map((conversation) => (
          <option key={conversation.id} value={conversation.id}>{conversationRowName(conversation, handle)}</option>
        ))}
      </select>
      <button type="submit" disabled={!selected || sending}>Send link</button>
      {notice ? <p role="status">{notice}</p> : null}
    </form>
  );
}

export default function SocialPostShare({ id, postId, hidden }: { id: string; postId: string; hidden: boolean }) {
  const { handle, accountRevision } = useAuth();
  const [showChats, setShowChats] = useState(false);
  const [chatsMounted, setChatsMounted] = useState(false);
  const [notice, setNotice] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(postUrl(postId));
      setNotice("Link copied.");
    } catch {
      setNotice("Couldn't copy the link.");
    }
  }

  async function share() {
    setNotice("");
    const input = { title: "A post on PUBMAXX", text: "A post on PUBMAXX", url: postUrl(postId) };
    if (isNativeApp() && await shareViaNativeSheet(input) !== "unavailable") return;
    if (navigator.share) {
      try {
        await navigator.share(input);
        return;
      } catch (error) {
        if (isUserCancelledShare(error)) return;
      }
    }
    setNotice("Couldn't open sharing. Copy the link instead.");
  }

  return (
    <section id={id} className="socialPostShare" aria-label="Share post" hidden={hidden}>
      <div className="socialPostReport">
        <button type="button" onClick={() => void share()}>Share via…</button>
        <button type="button" onClick={() => void copy()}>Copy link</button>
        <button type="button" aria-expanded={showChats} onClick={() => { setChatsMounted(true); setShowChats(!showChats); }}>Send to chat</button>
      </div>
      {chatsMounted ? (
        <div hidden={!showChats}>
          <ShareToChat key={accountRevision} postId={postId} handle={handle ?? ""} />
        </div>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
    </section>
  );
}
