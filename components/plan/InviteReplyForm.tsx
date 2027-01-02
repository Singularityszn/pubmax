import type { FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { displayHandle } from "@/lib/handleDisplay";
import type { RsvpStatus } from "@/lib/planInvite";

const CHOICES: ReadonlyArray<{ status: RsvpStatus; label: string; picture: string }> = [
  { status: "going", label: "Going", picture: "🍻" },
  { status: "maybe", label: "Maybe", picture: "🤔" },
  { status: "declined", label: "Can't go", picture: "👋" },
];

/** What a signed-out person fills in. Null once the reply belongs to an account. */
type GuestReply = { name: string; onName: (name: string) => void; onSignIn: () => void };

export default function InviteReplyForm({ handle, guest, status, onStatus, choiceDisabled, needsHandle, sending, onCancel, onSubmit }: {
  handle: string | null;
  guest: GuestReply | null;
  status: RsvpStatus | null;
  onStatus: (status: RsvpStatus) => void;
  choiceDisabled: boolean;
  needsHandle: boolean;
  sending: boolean;
  /** Set when an earlier reply stands, so leaving the form keeps it. */
  onCancel: (() => void) | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="inviteRsvp__form" aria-label="Can you make it?" onSubmit={onSubmit}>
      <div className="inviteRsvp__statusRow">
        {CHOICES.map((choice) => (
          <button
            key={choice.status}
            className="inviteRsvp__statusButton"
            data-primary={choice.status === "going" && !status && !needsHandle ? "" : undefined}
            type="button"
            disabled={choiceDisabled}
            aria-pressed={status === choice.status}
            onClick={() => onStatus(choice.status)}
          >
            <span aria-hidden="true">{choice.picture}</span> {choice.label}
          </button>
        ))}
      </div>
      {status || needsHandle ? (
        <div className="inviteRsvp__send">
          {guest ? (
            <label className="inviteRsvp__name">
              <span>Your first name</span>
              <input
                defaultValue={guest.name}
                onChange={(event) => guest.onName(event.target.value)}
                autoComplete="given-name"
                autoCapitalize="words"
                enterKeyHint="send"
                maxLength={40}
              />
            </label>
          ) : null}
          <Button type="submit" size="large" shape="pill" disabled={choiceDisabled || sending}>
            {sending ? "Sending…" : needsHandle ? "Choose a handle to reply" : "Send reply"}
          </Button>
        </div>
      ) : null}
      {handle ? <p className="inviteRsvp__as">Replying as {displayHandle(handle)}</p> : null}
      {guest && status && !onCancel ? (
        <p className="inviteRsvp__door">
          Have an account?{" "}
          <button type="button" className="inviteRsvp__textButton" onClick={guest.onSignIn}>Sign in</button>
        </p>
      ) : null}
      {onCancel ? <button type="button" className="inviteRsvp__textButton" onClick={onCancel}>Cancel</button> : null}
    </form>
  );
}
