import type { PlanInviteRsvpSummary } from "@/lib/planInvite";

export default function InviteReplySummary({ rsvp, stamp, isHost, removingId, removeGuest }: {
  rsvp: PlanInviteRsvpSummary | null;
  stamp: { id: string; revision: number } | null;
  isHost: boolean;
  removingId: string | null;
  removeGuest: (id: string) => Promise<void>;
}) {
  return rsvp ? <>
      <div className="inviteRsvp__summary">
        <span>
          <span className="inviteRsvp__count">{rsvp.counts.going}</span>{" "}
          <span className="inviteRsvp__countLabel">going</span>
        </span>
        <span>
          <span className="inviteRsvp__count">{rsvp.counts.maybe}</span>{" "}
          <span className="inviteRsvp__countLabel">maybe</span>
        </span>
      </div>

      {rsvp.guests.length > 0 ? (
        <ul className="inviteRsvp__guests">
          {rsvp.guests.map((guest) => (
            <li className="inviteRsvp__guest" key={guest.id}>
              <span className="inviteRsvp__guestName">{guest.displayName}</span>
              <span key={stamp?.id === guest.id ? stamp.revision : "rest"} data-stamp={stamp?.id === guest.id ? "true" : undefined} className={`inviteRsvp__guestStatus inviteRsvp__guestStatus--${guest.status}`}>
                {guest.status === "going" ? "Going" : "Maybe"}
              </span>
              {isHost ? (
                <button
                  type="button"
                  className="inviteRsvp__guestRemove"
                  disabled={removingId === guest.id}
                  onClick={() => void removeGuest(guest.id)}
                  aria-label={`Remove ${guest.displayName}`}
                >
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {rsvp.counts.going + rsvp.counts.maybe > rsvp.guests.length ? (
        <p className="inviteRsvp__more">
          +{rsvp.counts.going + rsvp.counts.maybe - rsvp.guests.length} more
        </p>
      ) : null}

      {rsvp.guests.length === 0 ? (
        <p className="inviteRsvp__empty">No public replies yet.</p>
      ) : null}

  </> : <p className="inviteRsvp__error" role="status">We couldn’t load the replies. Try again.</p>;

}
