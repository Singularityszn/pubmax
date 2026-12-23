import type { FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { displayHandle } from "@/lib/handleDisplay";
import type { RsvpStatus } from "@/lib/planInvite";

const CHOICES: ReadonlyArray<{ status: RsvpStatus; label: string }> = [
  { status: "going", label: "Going" },
  { status: "maybe", label: "Maybe" },
  { status: "declined", label: "Can't go" },
];

/** What a signed-out person fills in. Null once the reply belongs to an account. */
type GuestReply = { name: string; onName: (name: string) => void; onSignIn: () => void; replied: boolean };

export default function InviteReplyForm({ handle, guest, status, onStatus, choiceDisabled, submitDisabled, submitLabel, onSubmit }: {
  handle: string | null;
  guest: GuestReply | null;
  status: RsvpStatus | null;
  onStatus: (status: RsvpStatus) => void;
  choiceDisabled: boolean;
  submitDisabled: boolean;
  submitLabel: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form className="inviteRsvp__form" onSubmit={onSubmit}>
      {handle ? <p className="inviteRsvp__as">Replying as {displayHandle(handle)}</p> : null}
      <div className="inviteRsvp__statusRow">
        {CHOICES.map((choice) => (
          <button
            key={choice.status}
            type="button"
            className="inviteRsvp__statusButton"
            disabled={choiceDisabled}
            aria-pressed={status === choice.status}
            onClick={() => onStatus(choice.status)}
          >
            {choice.label}
          </button>
        ))}
      </div>
      {guest && status ? (
        <label className="inviteRsvp__name">
          <span>Your first name</span>
          <input
            value={guest.name}
            onChange={(event) => guest.onName(event.target.value)}
            autoComplete="given-name"
            autoCapitalize="words"
            enterKeyHint="send"
            maxLength={40}
          />
        </label>
      ) : null}
      <button type="submit" className="inviteRsvp__submit" disabled={submitDisabled}>
        {submitLabel}
      </button>
      {guest && (status || guest.replied) ? (
        <p className="inviteRsvp__door">
          {guest.replied ? "Want to vote or message people?" : "Have an account?"}{" "}
          <Button type="button" variant="ghost" onClick={guest.onSignIn}>
            {guest.replied ? "Create an account" : "Sign in"}
          </Button>
        </p>
      ) : null}
    </form>
  );
}
