"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/authContext";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import { planChatHref } from "@/lib/planChatSent";

type Chat = { id: string; title: string | null };

export async function readInvitationChats(planId: string, handle: string, signal: AbortSignal): Promise<Chat[]> {
  const response = await authedActionFetch(`/api/messages?handle=${encodeURIComponent(handle)}&planId=${planId}`,
    { cache: "no-store", signal }, { requiresIdentity: true });
  const body = await response.json();
  if (!response.ok || !Array.isArray(body?.chats)) throw new Error("chats");
  return body.chats;
}

export default function PlanInvitationChats({ planId }: { planId: string }) {
  const { user, handle, identityResolved, identityUnavailable, accountRevision } = useAuth();
  const [openPlan, setOpenPlan] = useState<string | null>(null);
  const scope = user && handle && identityResolved && !identityUnavailable ? `${user.id}:${accountRevision}:${handle}:${planId}` : null;
  return (
    <details key={planId} className="invite__more" onToggle={e => setOpenPlan(e.currentTarget.open ? planId : null)}>
      <summary>Chat about this Plan</summary>
      {openPlan === planId && <ChatLinks key={scope} planId={planId} handle={scope ? handle : null} />}
    </details>
  );
}

function ChatLinks({ planId, handle }: { planId: string; handle: string | null }) {
  const [chats, setChats] = useState<Chat[]>([]);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!handle) return;
    let current: AbortController;
    const refresh = () => {
      current?.abort();
      const controller = current = new AbortController();
      setChats([]);
      setNotice("");
      void readInvitationChats(planId, handle, controller.signal).then(result => {
        if (!controller.signal.aborted) setChats(result);
      }).catch(() => { if (!controller.signal.aborted) setNotice("Couldn’t check your chats."); });
    };
    refresh();
    const visibility = () => {
      if (document.visibilityState === "visible") refresh();
      else { current.abort(); setChats([]); }
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      current.abort();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [handle, planId]);
  const ask = "Could you start a separate chat with me for this night?";
  return (
    <>
      {chats.map(({ id, title }, index) => (
        <Link<string> className="inviteRsvp__textButton" key={id} href={planChatHref(id, planId)} prefetch={false}>
          Open {title || `group chat ${index + 1}`}
        </Link>
      ))}
      <p>Only current members can open a chat. Leaving ends access. A reply never adds you.</p>
      <p>Need a chat? Send this to your host where you got the invite.</p>
      <p>{ask}</p>
      <Button variant="secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(ask); setNotice("Request copied."); }
        catch { setNotice("Select the words above to copy them."); }
      }}>Copy chat request</Button>
      {notice ? <p role="status">{notice}</p> : null}
    </>
  );
}
