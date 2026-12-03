import Link from "next/link";
import ReportPerson from "@/components/social/ReportPerson";
import { displayHandle } from "@/lib/handleDisplay";
import type { SocialCrewPageDTO } from "@/lib/socialCrew";
import { crewBoardPath } from "@/lib/socialCrewsUi";

export default function CrewMembers({ crew, busy, onRemove }: {
  crew: SocialCrewPageDTO;
  busy?: boolean;
  onRemove?: (member: { memberId: string; label: string }) => void;
}) {
  return (
    <section aria-labelledby="crew-members-title">
      <h2 id="crew-members-title" className="crews__title">
        Who is in
      </h2>
      <ul className="crews__members">
        {crew.members.map((member) => (
          <li key={member.memberId} className="crews__member">
            <Link
              className="crews__memberHandle"
              prefetch={false}
              href={`/u/${encodeURIComponent(member.handle)}`}
            >
              {displayHandle(member.handle)}
            </Link>
            <div className="crews__formActions"><span className="crews__memberRole">
              {member.role === "owner"
                ? "Host"
                : member.role === "cohost"
                  ? "Co-host"
                  : "In"}
            </span>
            {onRemove && member.role !== "owner" ? (
              <button className="crews__button" type="button" disabled={busy}
                aria-label={`Remove ${displayHandle(member.handle)}`}
                onClick={() => onRemove({ memberId: member.memberId, label: displayHandle(member.handle) })}>
                Remove
              </button>
            ) : null}</div>
          </li>
        ))}
        {crew.inviteGuests?.map((guest) => (
          <li key={guest.id} className="crews__member">
            <span className="crews__memberHandle">{guest.name}</span>
            <div className="crews__formActions"><span className="crews__memberRole">In</span>
            {onRemove ? (
              <button className="crews__button" type="button" disabled={busy}
                aria-label={`Remove ${guest.name}`} onClick={() => onRemove({ memberId: guest.id, label: guest.name })}>
                Remove
              </button>
            ) : null}</div>
          </li>
        ))}
      </ul>
      <Link<string> className="crewPage__planLink" prefetch={false} href={crewBoardPath(crew.crewId)}>
        Crew leaderboard
      </Link>
      <ReportPerson
        handles={crew.members
          .filter((member) => member.memberId !== crew.viewer.memberId)
          .map((member) => member.handle)}
      />
    </section>
  );
}
