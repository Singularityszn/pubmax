"use client";

import { useMemo } from "react";

import type { MessageDTO } from "@/lib/messages";
import { MESSAGE_QUICK_REPLIES } from "@/lib/messagePlanDetail";

import "@/components/messages/messagePlanCard.css";

/**
 * One tap sends a short line about the night. Offered only in a chat that holds
 * a plan, and only while the field is empty, so a chip never eats a draft.
 */
export default function MessageQuickReplies({ messages, hidden, disabled, onSend }: {
  messages: readonly MessageDTO[];
  hidden: boolean;
  disabled: boolean;
  onSend: (text: string) => void;
}) {
  const holdsPlan = useMemo(() => messages.some((m) => !m.unsent && m.attachment?.kind === "event"), [messages]);
  if (hidden || !holdsPlan) return null;
  return (
    <div className="messageQuickReplies" role="group" aria-label="Quick replies">
      {MESSAGE_QUICK_REPLIES.map((text) => (
        <button key={text} type="button" className="messageQuickReply" disabled={disabled} onClick={() => onSend(text)}>
          {text}
        </button>
      ))}
    </div>
  );
}
