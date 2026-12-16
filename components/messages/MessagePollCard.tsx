"use client";

// A poll inside a bubble: the question, one button per option, and what the
// thread has answered.
//
// WHAT IT SHOWS AND WHAT IT NEVER SHOWS. Counts and the share of the vote, plus
// a mark on the option THIS reader chose. No voter is named — not to the
// author, not to the person who opened the thread — because in a room of five
// people "who picked the Wetherspoon" changes what people are willing to
// answer, and the honest way to have that conversation is out loud in the
// thread (`lib/messagePoll.ts` rule 2).

import { useCallback, useLayoutEffect, useState } from "react";

import {
  pollOptionLabel,
  pollOptionShare,
  pollTotalLine,
  POLL_UNREADABLE_LINE,
  type MessagePollView,
} from "@/lib/messagePoll";

export default function MessagePollCard({
  poll,
  disabled,
  onVote,
}: {
  poll: MessagePollView;
  /** True for a message this reader cannot answer (an outbox bubble, a flagged row). */
  disabled?: boolean;
  onVote?: (optionIndex: number, signal: AbortSignal) => Promise<boolean>;
}): React.JSX.Element {
  const [attempt, setAttempt] = useState<{
    index: number;
    previous: number | null;
    owner: AbortController | null;
  } | null>(null);
  // A reopened thread can still show the original answer while a change is in flight.
  if (attempt && attempt.index !== attempt.previous && attempt.index === poll.viewerOptionIndex) setAttempt(null);
  const owner = attempt?.owner;
  useLayoutEffect(() => () => owner?.abort(), [owner]);
  const busy = Boolean(owner);
  const pending = busy ? attempt?.index : undefined;

  const vote = useCallback(
    async (optionIndex: number) => {
      if (!onVote || busy || disabled) return;
      const request = new AbortController();
      const choice = { index: optionIndex, previous: poll.viewerOptionIndex };
      setAttempt({ ...choice, owner: request });
      const confirmed = await onVote(optionIndex, request.signal).catch(() => false);
      if (request.signal.aborted) return;
      setAttempt(confirmed ? null : { ...choice, owner: null });
    },
    [busy, disabled, onVote, poll.viewerOptionIndex],
  );

  if (!poll.question?.trim() || !Array.isArray(poll.options) || poll.options.length < 2) {
    return <p className="messagePollError">{POLL_UNREADABLE_LINE}</p>;
  }

  return (
    <div className="messagePoll">
      <p className="messagePollQuestion">{poll.question}</p>
      <ul className="messagePollOptions">
        {poll.options.map((option) => {
          const chosen = poll.viewerOptionIndex === option.index;
          const share = pollOptionShare(option.votes, poll.totalVotes);
          return (
            <li key={option.index}>
              <button
                type="button"
                className="messagePollOption"
                aria-pressed={chosen}
                aria-busy={pending === option.index}
                aria-label={pollOptionLabel(option, poll.totalVotes)}
                disabled={disabled || busy || !onVote}
                onClick={() => void vote(option.index)}
              >
                <span
                  className="messagePollBar"
                  style={{ "--message-poll-share": `${share}%` } as React.CSSProperties}
                  aria-hidden="true"
                />
                <span className="messagePollOptionLabel">
                  {option.label}{pending === option.index ? " · Sending…" : ""}
                </span>
                {poll.totalVotes > 0 ? (
                  <span className="messagePollOptionCount">{option.votes}</span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="messagePollTotal" role="status">
        {busy && <span className="sr-only">Sending your answer. </span>}
        {pollTotalLine(poll.totalVotes)}
      </p>
      {attempt?.owner === null ? (
        <p className="messagePollError" role="alert">
          Couldn’t confirm your answer. Try again.
        </p>
      ) : null}
    </div>
  );
}
