import CrawlJoinAction from "@/components/social/CrawlJoinAction";
import { crawlMeetingClosure, crawlMeetingLine } from "@/lib/crawlMeetingPlace";
import { displayHandle } from "@/lib/handleDisplay";
import type { SocialCrewPreviewDTO } from "@/lib/socialCrew";
import { crewStartsCaption } from "@/lib/socialCrewsUi";

export default function CrewDetailPreview({
  crew,
  invitationId,
  busy,
  onDecideInvitation,
  onChangeJoinRequest,
}: {
  crew: SocialCrewPreviewDTO;
  invitationId: string | null;
  busy: boolean;
  onDecideInvitation: (decision: "accept" | "decline") => void;
  onChangeJoinRequest: (action: "request" | "cancel") => void;
}) {
  const starts = crewStartsCaption(crew.startsAt);
  const canDecideInvitation = invitationId && (crew.canDecideInvitation ??
    (crew.acceptsRequests !== true && crew.joinRequestState === "none"));
  return (
    <>
      <header className="crewPage__head">
        <h1>{crew.title}</h1>
        <p className="crewPage__meta">
          {crew.hostHandle ? <span>{displayHandle(crew.hostHandle)}</span> : null}
          {crew.nightArea ? <span>{crew.nightArea}</span> : null}
          {starts ? <time dateTime={crew.startsAt}>{starts}</time> : null}
        </p>
      </header>
      {crew.stopVenueName ? <p className="crews__note">{crawlMeetingLine(crew.stopVenueName, crawlMeetingClosure(crew.stopVenueId, crew.startsAt))}</p> : null}
      {canDecideInvitation ? (
        <section className="crews__notice">
          <p>You were invited to this night.</p>
          <div className="crews__formActions">
            <button
              type="button"
              className="crews__button crews__button--primary"
              disabled={busy}
              onClick={() => onDecideInvitation("accept")}
            >
              {busy ? "Working…" : "Join the crew"}
            </button>
            <button
              type="button"
              className="crews__button"
              disabled={busy}
              onClick={() => onDecideInvitation("decline")}
            >
              Decline invitation
            </button>
          </div>
        </section>
      ) : (
        <CrawlJoinAction state={crew.joinRequestState} acceptsRequests={crew.acceptsRequests} busy={busy}
          onRequest={() => onChangeJoinRequest("request")} onCancel={() => onChangeJoinRequest("cancel")} />
      )}
    </>
  );
}
