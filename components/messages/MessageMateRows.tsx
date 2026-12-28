"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronRight, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { invalidateMessagesInbox } from "@/lib/messagesInboxClient";
import { ADD_FRIENDS_HREF } from "@/lib/messageVenueId";
import { postMessage } from "@/lib/postMessage";

import MateRow, { mateName } from "./MateRow";
import type { MessageRecipient } from "./useMessageRecipientSearch";

const OPEN_FAILED = "Couldn’t open that chat. Try again.";

/** The end of the inbox: mates with no chat yet, then Add friends. A tap on a mate opens the chat and sends nothing. */
export default function MessageMateRows({ viewer, mates, beside }: {
  viewer: string;
  mates: readonly MessageRecipient[];
  /** True beside an open chat, whose own Send is the one filled control. */
  beside: boolean;
}) {
  const router = useRouter();
  const [opening, setOpening] = useState("");
  const [error, setError] = useState("");
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);

  async function open(mate: string) {
    if (run.current) return;
    const controller = new AbortController();
    run.current = controller;
    setOpening(mate);
    setError("");
    let failure = OPEN_FAILED;
    try {
      const response = await postMessage("/api/messages", { action: "open", handle: viewer, other: mate }, null, controller.signal);
      const body: unknown = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      const id = (body as { conversationId?: unknown } | null)?.conversationId;
      if (response.ok && typeof id === "string" && id) {
        invalidateMessagesInbox(viewer);
        router.push(`/messages/${encodeURIComponent(id)}`);
        return;
      }
      if (!response.ok) failure = errorMessageFrom(body, OPEN_FAILED);
    } catch {
      if (controller.signal.aborted) return;
    }
    run.current = null;
    setOpening("");
    setError(offlineOrMessage(failure));
  }

  return (
    <>
      {error ? <p className="sendPubError" role="alert">{error}</p> : null}
      {mates.length > 0 ? <ul className="mateList" aria-label="Mates to message">
        {mates.map((person) => (
          <li key={person.handle}>
            <button type="button" className="mateRow" aria-disabled={opening ? true : undefined}
              aria-label={`Send ${mateName(person)} a message`} onClick={() => void open(person.handle)}>
              <MateRow person={person} line={opening === person.handle ? "Opening…" : "Send a message"}
                end={<ChevronRight size={ICON_SIZE.inline} aria-hidden="true" />} />
            </button>
          </li>
        ))}
      </ul> : null}
      <div className="messagesFoot">
        <Button asChild size="large" shape="pill" variant={beside ? "secondary" : "primary"}>
          <Link<string> href={ADD_FRIENDS_HREF} prefetch={false}><UserPlus size={ICON_SIZE.inline} aria-hidden="true" />Add friends</Link>
        </Button>
      </div>
    </>
  );
}
