"use client";

import Link from "next/link";
import { useMemo } from "react";
import { linkifyMessageBody, otherHandleFromThreadRead, type MessageDTO, type ThreadIdentity } from "@/lib/messages";

export function MessageBody({ body }: { body: string }): React.JSX.Element {
  const segments = useMemo(() => linkifyMessageBody(body), [body]);
  return (
    <>
      {segments.map((seg, i) =>
        seg.type === "mention" ? (
          <Link key={i} href={`/u/${encodeURIComponent(seg.handle)}`} className="messageMention">
            {seg.raw}
          </Link>
        ) : seg.type === "text" ? (
          <span key={i}>{seg.text}</span>
        ) : seg.type === "plan-invite" ? (
          <Link<string> key={i} href={seg.href} className="messageMention messagePlanInvite" prefetch={false}>
            Open invite
          </Link>
        ) : (
          <Link<string> key={i} href={seg.href} className="messageMention" prefetch={seg.type === "social-post" ? false : undefined}>
            {seg.type === "social-post" ? "Open Social post" : seg.text}
          </Link>
        ),
      )}
    </>
  );
}

export function ThreadReadRecovery({ visible, pending, onRetry }: { visible: boolean; pending: boolean; onRetry: () => void }) {
  if (!visible) return null;
  return <p className="inboxStaleNotice threadReadRecovery" role="status">
    Couldn&rsquo;t refresh these messages. They show what loaded last.
    <button type="button" className="threadRetryBtn" aria-disabled={pending} aria-busy={pending} onClick={onRetry}>
      {pending ? "Trying again…" : "Try again"}
    </button>
  </p>;
}

export type ThreadState =
  | "loading"
  | "ready"
  | "notfound"
  | "signedout"
  | "unreachable"
  /** This reader has just left a group. The thread stays; the way in does not. */
  | "left"
  /** This reader has just deleted the chat from their own inbox. */
  | "deleted";

export type ThreadReadKey = {
  conversationId: string;
  accountRevision: number;
};

export function sameThreadReadKey(
  key: ThreadReadKey | null,
  conversationId: string,
  accountRevision: number,
): boolean {
  return key?.conversationId === conversationId && key?.accountRevision === accountRevision;
}

export function assertOlderMessagePage(
  body: { messages?: MessageDTO[]; hasOlderMessages?: boolean },
  before: string,
): asserts body is { messages: MessageDTO[]; hasOlderMessages: boolean } {
  if (!Array.isArray(body.messages) || typeof body.hasOlderMessages !== "boolean" || body.messages.some(message =>
    !message.visibilitySequence || !/^[1-9]\d*$/.test(message.visibilitySequence) || BigInt(message.visibilitySequence) >= BigInt(before),
  ) || (body.hasOlderMessages && body.messages.length === 0)) throw new Error("Incomplete chat history");
}

export type ThreadHead = { key: ThreadReadKey; identity: ThreadIdentity | null; otherHandle: string };

export function retainedThreadHead(key: ThreadReadKey, identity: ThreadIdentity | null, messages: MessageDTO[], viewer: string, previous: ThreadHead | null): ThreadHead {
  const held = sameThreadReadKey(previous?.key ?? null, key.conversationId, key.accountRevision) ? previous : null;
  return {
    key,
    identity: identity ?? held?.identity ?? null,
    otherHandle: otherHandleFromThreadRead(identity, messages, viewer) || held?.otherHandle || "",
  };
}

