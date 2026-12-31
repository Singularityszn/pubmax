import ShareLinkButton from "@/components/share/ShareLinkButton";
import { CREW_MAX_MEMBERS } from "@/lib/crew";
import { RSVP_PLAN_CEILING, type PlanInviteRsvpSummary } from "@/lib/planInvite";

/** Every Going reply takes a crew seat, and the host holds one. */
function hasRoom({ counts }: PlanInviteRsvpSummary): boolean {
  return counts.going + 1 < CREW_MAX_MEMBERS && counts.going + counts.maybe < RSVP_PLAN_CEILING;
}

/** A guest who is going passes the same invite on, while there is known to be room for a friend. */
export default function InvitePassOn({ token, rsvp }: {
  token: string; rsvp: PlanInviteRsvpSummary | null;
}): React.JSX.Element | null {
  if (!rsvp || !hasRoom(rsvp)) return null;
  return (
    <div className="inviteRsvp__passOn">
      <ShareLinkButton path={`/invite/${encodeURIComponent(token)}`} title="You’re invited to a night out" text="Come along with us."
        surface="plan" variant="secondary" size="large" shape="pill"
        failed="Couldn’t copy the invite. Copy the page address instead.">
        Bring a friend
      </ShareLinkButton>
    </div>
  );
}
