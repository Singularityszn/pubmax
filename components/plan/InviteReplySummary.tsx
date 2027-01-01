import { ICON_SIZE } from "@/lib/iconScale";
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

export function repliesLine({ going, maybe }: PlanInviteRsvpSummary["counts"]): string {
  return [going ? `${going} going` : "", maybe ? `${maybe} maybe` : ""].filter(Boolean).join(", ");
}

export default function InviteReplySummary({ host, rsvp, isHost, removingId, removeGuest, retry, retrying }: {
  host: string | null;
  rsvp: PlanInviteRsvpSummary | null;
  isHost: boolean;
  removingId: string | null;
  removeGuest: (id: string) => Promise<void>;
  retry: () => void;
  retrying: boolean;
}) {
  const hosting = host ? <span>{host} is hosting</span> : null;
  const hostOnly = hosting ? <p className="invite__host"><InviteFace order="host" />{hosting}</p> : null;
  if (!rsvp) return (
    <>
      {hostOnly}
      <div className="inviteRsvp__error">
        <p role="status">We couldn’t load the replies.</p>
        <Button type="button" variant="ghost" onClick={retry} disabled={retrying} aria-busy={retrying}>{retrying ? "Trying again…" : "Try again"}</Button>
      </div>
    </>
  );
  if (rsvp.counts.going + rsvp.counts.maybe === 0) return hostOnly;
  // Newest first, so counting from the end keeps a face with its guest as others reply.
  const people = rsvp.guests.map((guest, index) => ({ ...guest, order: rsvp.guests.length - 1 - index }));

  return (
    <details className="invite__more inviteRsvp__who">
      <summary>
        <span className="invite__faces">
          {host ? <InviteFace order="host" /> : null}
          {people.slice(0, host ? 3 : 4).map((guest) => <InviteFace key={guest.id} order={guest.order} />)}
        </span>
        <span className="inviteRsvp__people">
          {hosting}
          <span className="inviteRsvp__summary">{repliesLine(rsvp.counts)}</span>
        </span>
        <ChevronDown size={ICON_SIZE.inline} aria-hidden="true" />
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
    </details>
  );
}
