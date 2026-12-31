import ShareLinkButton from "@/components/share/ShareLinkButton";
import { RSVP_PLAN_CEILING, type PlanInviteRsvpSummary } from "@/lib/planInvite";

/** A guest who is going passes the same invite on, while the guest list has room. */
export default function InvitePassOn({ token, title, rsvp }: {
  token: string; title: string; rsvp: PlanInviteRsvpSummary | null;
}): React.JSX.Element | null {
  if (rsvp && rsvp.counts.going + rsvp.counts.maybe >= RSVP_PLAN_CEILING) return null;
  return (
    <div className="inviteRsvp__passOn">
      <ShareLinkButton path={`/invite/${encodeURIComponent(token)}`} title={title} text="Come along with us."
        surface="plan" variant="secondary" size="large" shape="pill"
        failed="Couldn’t copy the invite. Copy the page address instead.">
        Bring a mate
      </ShareLinkButton>
    </div>
  );
}
