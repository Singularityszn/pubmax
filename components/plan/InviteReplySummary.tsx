import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { PlanInviteRsvpSummary } from "@/lib/planInvite";

const FACES = 9;
const HOST_FACE = 2;

/** One of the house faces. It is decoration: nobody picked it. */
export function InviteFace({ order }: { order: number | "host" }) {
  const face = order === "host" ? HOST_FACE : (HOST_FACE + 1 + (order % (FACES - 1))) % FACES;
  return <span className="invite__face" aria-hidden="true" style={{ backgroundImage: `url(/brand/board/mate-${face}.svg)` }} />;
}

function repliesLine({ going, maybe }: PlanInviteRsvpSummary["counts"]): string {
  return [going ? `${going} going` : "", maybe ? `${maybe} maybe` : ""].filter(Boolean).join(", ");
}

export default function InviteReplySummary({ rsvp, isHost, removingId, removeGuest, retry, retrying }: {
  rsvp: PlanInviteRsvpSummary | null;
  isHost: boolean;
  removingId: string | null;
  removeGuest: (id: string) => Promise<void>;
  retry: () => void;
  retrying: boolean;
}) {
  if (!rsvp) return (
    <div className="inviteRsvp__error">
      <p role="status">We couldn’t load the replies.</p>
      <Button type="button" variant="ghost" onClick={retry} disabled={retrying} aria-busy={retrying}>{retrying ? "Trying again…" : "Try again"}</Button>
    </div>
  );
  const total = rsvp.counts.going + rsvp.counts.maybe;
  if (total === 0) return null;
  // Newest first, so counting from the end keeps a face with its guest as others reply.
  const people = rsvp.guests.map((guest, index) => ({ ...guest, order: rsvp.guests.length - 1 - index }));

  return (
    <details className="invite__more inviteRsvp__who">
      <summary>
        <span className="invite__faces">{people.slice(0, 4).map((guest) => <InviteFace key={guest.id} order={guest.order} />)}</span>
        <span className="inviteRsvp__summary">{repliesLine(rsvp.counts)}</span>
        <ChevronDown size={20} aria-hidden="true" />
      </summary>
      <ul className="inviteRsvp__guests">
        {people.map((guest) => (
          <li className="inviteRsvp__guest" key={guest.id}>
            <InviteFace order={guest.order} />
            <span className="inviteRsvp__guestName">{guest.displayName}</span>
            <span className="inviteRsvp__guestStatus">{guest.status === "going" ? "Going" : "Maybe"}</span>
            {isHost ? (
              <button
                type="button"
                className="inviteRsvp__textButton"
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
      {total > people.length ? <p className="inviteRsvp__more">{total - people.length} more</p> : null}
    </details>
  );
}
